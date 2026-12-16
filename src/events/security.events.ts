// src/events/security.events.ts
import { appEvents } from '../lib/events';
import { cacheRedis } from '../lib/cache';

// Listens for failed login attempts and tracks per-IP/client burst counts atomically in Redis
appEvents.on('auth:login-failed', async (data) => {
  try {
    const source = data.ip || data.deviceInfo || 'unknown';
    const key = `login-failures:${source}`; // Stored in Redis as docuchat:login-failures:<source>

    // INCR atomically increments the counter in Redis (safe under concurrent brute-force requests)
    const failures = await cacheRedis.incr(key);

    // Start the 15-minute (900s) window on the very first failed attempt
    if (failures === 1) {
      await cacheRedis.expire(key, 900);
    }

    if (failures >= 5) {
      console.warn(
        `Security: ${failures} failed logins from ${source} for ${data.email}`
      );
    }
  } catch (error) {
    console.error('Failed to track login failure:', error);
  }
});