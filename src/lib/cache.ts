import IORedis from 'ioredis';
import crypto from 'crypto';
import { cacheOperations } from './metrics';

export const cacheRedis = new IORedis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  keyPrefix: 'docuchat:',
});

export const CACHE_TTL = {
  PERMISSIONS: 300,       // 5 minutes
  DOCUMENT: 600,          // 10 minutes
  CONVERSATION_LIST: 120, // 2 minutes
  EMBEDDING: 604800,      // 7 days
  RAG_RESULT: 3600,       // 1 hour
} as const;

export async function cacheGet<T>(key: string): Promise<T | null> {
  const raw = await cacheRedis.get(key);
  if (!raw) {
    cacheOperations.inc({ operation: 'get', result: 'miss' });
    return null;
  }
  try {
    cacheOperations.inc({ operation: 'get', result: 'hit' });
    return JSON.parse(raw) as T;
  } catch {
    cacheOperations.inc({ operation: 'get', result: 'miss' });
    return null;
  }
}

export async function cacheSet(
  key: string,
  value: unknown,
  ttlSeconds: number
): Promise<void> {
  await cacheRedis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  cacheOperations.inc({ operation: 'set', result: 'ok' });
}

export async function cacheDel(key: string): Promise<void> {
  await cacheRedis.del(key);
}

export async function cacheDelPattern(pattern: string): Promise<void> {
  // Note: scanStream matches full Redis keys including keyPrefix
  const stream = cacheRedis.scanStream({
    match: `docuchat:${pattern}`,
    count: 100,
  });
  const pipeline = cacheRedis.pipeline();

  for await (const keys of stream) {
    for (const fullKey of keys as string[]) {
      const strippedKey = fullKey.replace(/^docuchat:/, '');
      pipeline.del(strippedKey);
    }
  }

  await pipeline.exec();
}

export function hashKey(...parts: string[]): string {
  const data = parts.join(':');
  return crypto.createHash('sha256').update(data).digest('hex').substring(0, 16);
}

export async function cacheGetOrSet<T>(
  key: string,
  ttlSeconds: number,
  fetchFn: () => Promise<T>
): Promise<T> {
  // 1. Check cache
  const cached = await cacheGet<T>(key);
  if (cached !== null) return cached;

  // 2. Acquire short-lived lock to prevent cache stampede
  const lockKey = `lock:${key}`;
  const acquired = await cacheRedis.set(lockKey, '1', 'EX', 5, 'NX');

  if (acquired) {
    try {
      const value = await fetchFn();
      await cacheSet(key, value, ttlSeconds);
      return value;
    } finally {
      await cacheRedis.del(lockKey);
    }
  }

  // 3. Another request holds the lock — wait briefly and retry cache
  await new Promise((resolve) => setTimeout(resolve, 100));
  const retried = await cacheGet<T>(key);
  if (retried !== null) return retried;

  // 4. Fallback if lock holder failed
  return fetchFn();
}