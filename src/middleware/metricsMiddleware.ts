// src/middleware/metricsMiddleware.ts

import { Request, Response, NextFunction } from 'express';
import { httpRequestsTotal, httpRequestDuration } from '../lib/metrics';

// Normalize dynamic UUIDs and numeric IDs to :id / :num to prevent Prometheus cardinality explosion
function normalizePath(path: string): string {
  return path
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      ':id'
    )
    .replace(/\/\d+/g, '/:num');
}

export function metricsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (req.path === '/metrics') return next();

  const initialPath = normalizePath(req.route?.path || req.path);
  const end = httpRequestDuration.startTimer({
    method: req.method,
    path: initialPath,
  });

  res.on('finish', () => {
    const finalPath = normalizePath(req.route?.path || req.path);
    httpRequestsTotal.inc({
      method: req.method,
      path: finalPath,
      status_code: res.statusCode.toString(),
    });
    end();
  });

  next();
}