
// src/middleware/authenticate.ts
import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../lib/tokens';
import { prisma } from '../lib/prisma';
import { cacheGetOrSet } from '../lib/cache';

// Extend Express Request to include id, role, and subscription tier
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: string; tier: string };
    }
  }
}

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;

  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided' });
    return;
  }

  const token = header.split(' ')[1];

  try {
    const payload = verifyAccessToken(token);

    // Ensure callers cannot pass a refresh token as an access token
    if (payload.type !== 'access') {
      res.status(401).json({ error: 'Invalid token type' });
      return;
    }

    // Load user's subscription tier from Redis (5-min TTL) so tier-based rate limiters stay fast
    const tier = await cacheGetOrSet<string>(
      `user-tier:${payload.sub}`,
      300,
      async () => {
        const user = await prisma.user.findUnique({
          where: { id: payload.sub },
          select: { tier: true },
        });
        return user?.tier || 'free';
      }
    );

    // Attach full user context to the request
    req.user = { id: payload.sub, role: payload.role, tier };
    next();
  } catch (error: any) {
    if (error.name === 'TokenExpiredError') {
      res.status(401).json({ error: 'Token expired' });
      return;
    }
    res.status(401).json({ error: 'Invalid token' });
  }
}