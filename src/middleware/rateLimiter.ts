// src/middleware/rateLimiter.ts
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { Request } from 'express';
import { cacheRedis } from '../lib/cache';

// Helper to normalize IPv4 and IPv6 addresses (prevents IPv6 address-rotation bypasses)
function getClientIpKey(req: Request): string {
  return ipKeyGenerator(req.ip || '127.0.0.1');
}

// Factory helper that builds a Redis-backed rate limiter with consistent error formatting
function createLimiter(options: {
  prefix: string;
  windowMs: number;
  max: number | ((req: Request) => number);
  message: string;
  keyGenerator?: (req: Request) => string;
}) {
  return rateLimit({
    windowMs: options.windowMs, // Rolling time window in milliseconds
    max: options.max,           // Max requests allowed in that window (static or dynamic per tier)
    standardHeaders: true,      // Sends RFC-standard RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset
    legacyHeaders: false,       // Disables deprecated X-RateLimit-* headers

    // Store counters in Redis so limits work across multiple server instances
    store: new RedisStore({
      // Note: .call() bypasses ioredis's keyPrefix, so we explicitly namespace keys here
      prefix: `docuchat:rl:${options.prefix}:`,
      sendCommand: (...args: string[]) => (cacheRedis as any).call(...args),
    }),

    // Consistent JSON error payload matching the rest of DocuChat's API
    message: {
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: options.message,
      },
    },

    // Bucket key: use authenticated user's ID (follows user across IPs), or normalized IP fallback
    keyGenerator:
      options.keyGenerator ||
      ((req: Request) => (req as any).user?.id || getClientIpKey(req)),
  });
}

// 1. Auth limiter: keyed strictly by normalized IP since the caller isn't logged in yet (10 attempts / 15 min)
export const authLimiter = createLimiter({
  prefix: 'auth',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  message: 'Too many auth attempts. Please try again later.',
  keyGenerator: getClientIpKey,
});

// 2. General API limiter: scales by subscription tier (100 free / 500 pro / 2000 enterprise per 15 min)
export const apiLimiter = createLimiter({
  prefix: 'api',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: (req: Request) => {
    const tier = (req as any).user?.tier || 'free';
    const limits: Record<string, number> = {
      free: 100,
      pro: 500,
      enterprise: 2000,
    };
    return limits[tier] || 100;
  },
  message: 'Rate limit exceeded. Please slow down.',
});

// 3. Document upload limiter: stacks on top of apiLimiter to protect worker & storage capacity (1 hour window)
export const uploadLimiter = createLimiter({
  prefix: 'upload',
  windowMs: 60 * 60 * 1000, // 1 hour
  max: (req: Request) => {
    const tier = (req as any).user?.tier || 'free';
    const limits: Record<string, number> = {
      free: 5,
      pro: 50,
      enterprise: 500,
    };
    return limits[tier] || 5;
  },
  message: 'Upload limit reached. Please try again later.',
});

// 4. Chat/AI query limiter: protects expensive LLM calls per minute (10 free / 30 pro / 100 enterprise)
export const chatLimiter = createLimiter({
  prefix: 'chat',
  windowMs: 60 * 1000, // 1 minute
  max: (req: Request) => {
    const tier = (req as any).user?.tier || 'free';
    const limits: Record<string, number> = {
      free: 10,
      pro: 30,
      enterprise: 100,
    };
    return limits[tier] || 10;
  },
  message: 'Too many queries. Please slow down.',
});
