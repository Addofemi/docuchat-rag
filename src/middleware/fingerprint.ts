// src/middleware/fingerprint.ts
import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

// Builds a deterministic 16-char hash from network + browser headers to spot multi-account abuse from one client
export function attachFingerprint(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  const signals = [
    req.ip || '',
    req.headers['user-agent'] || '',
    req.headers['accept-language'] || '',
    req.headers['accept-encoding'] || '',
  ];

  // Combine signals and take the first 16 hex chars of SHA-256
  const fingerprint = crypto
    .createHash('sha256')
    .update(signals.join('|'))
    .digest('hex')
    .substring(0, 16);

  // Attach to req so downstream middleware, limiters, or audit logs can inspect it
  (req as any).fingerprint = fingerprint;
  next();
}