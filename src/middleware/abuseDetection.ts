// src/middleware/abuseDetection.ts
import { Request, Response, NextFunction } from 'express';
import { cacheRedis } from '../lib/cache';

// Detects scraping behavior by counting unique document IDs accessed by a user within 5 minutes
export async function trackSuspiciousActivity(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  try {
    const userId = (req as any).user?.id;
    if (!userId) return next(); // Only track authenticated users

    // Match single-document read requests like /documents/<id>
    if (req.path.match(/\/documents\/[\w-]+$/)) {
      const key = `access-pattern:${userId}`; // Stored in Redis as docuchat:access-pattern:<userId>
      const docId = req.params.id as string;

      if (docId) {
        // SADD adds docId to a Redis Set (automatically deduplicates repeated reads of the same doc)
        await cacheRedis.sadd(key, docId);
        // Set/refresh a 5-minute rolling expiry window
        await cacheRedis.expire(key, 300);

        // SCARD returns the total number of unique document IDs in the set
        const uniqueDocs = await cacheRedis.scard(key);

        if (uniqueDocs > 50) {
          console.warn(
            `Suspicious: user ${userId} accessed ${uniqueDocs} unique documents in 5 min`
          );
        }
      }
    }
  } catch (error) {
    // Never block legitimate traffic if Redis abuse tracking hiccups
    console.error('Abuse detection check failed:', error);
  }

  next();
}