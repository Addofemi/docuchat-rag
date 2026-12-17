// src/routes/health.ts

import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { cacheRedis } from '../lib/cache';

const router = Router();

// Liveness check: is the Node.js process running?
router.get('/health/live', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// Readiness check: are PostgreSQL AND Redis reachable? Returns 503 if either is down
router.get('/health/ready', async (_req, res) => {
  const checks: Record<string, any> = {};

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = { status: 'ok' };
  } catch (error) {
    checks.database = {
      status: 'error',
      message: (error as Error).message,
    };
  }

  try {
    await cacheRedis.ping();
    checks.redis = { status: 'ok' };
  } catch (error) {
    checks.redis = {
      status: 'error',
      message: (error as Error).message,
    };
  }

  const allHealthy = Object.values(checks).every((c) => c.status === 'ok');

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    checks,
  });
});

export default router;