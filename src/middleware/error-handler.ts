// src/middleware/error-handler.ts

import { Request, Response, NextFunction } from 'express';
import { AppError } from '../lib/errors';

// Redacts JWTs, API keys, passwords, and DB credentials from strings before logging or responding
function scrubSensitiveData(value: unknown): unknown {
  if (typeof value !== 'string') return value;

  const patterns = [
    /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,               // JWT Bearer tokens
    /sk-[A-Za-z0-9_-]{20,}/g,                          // OpenAI-style secret API keys
    /password["']?\s*[:=]\s*["']?[^"'\s,}]+/gi,        // Passwords in JSON or query/key-value strings
    /(postgres(?:ql)?|mysql|mongodb|redis):\/\/[^\s"']+/gi, // Connection strings with embedded credentials
  ];

  let scrubbed = value;
  for (const pattern of patterns) {
    scrubbed = scrubbed.replace(pattern, '[REDACTED]');
  }
  return scrubbed;
}

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  // Handle known operational errors (400, 401, 403, 404, etc.) cleanly
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      message: scrubSensitiveData(err.message),
    });
  }

  // Handle CORS rejections with a 403 instead of a generic 500
  if (err.message && err.message.includes('not allowed by CORS')) {
    return res.status(403).json({
      success: false,
      message: err.message,
    });
  }

  // Scrub both the error message and stack trace before writing to server logs
  const safeMessage = scrubSensitiveData(err.message);
  const safeStack = scrubSensitiveData(err.stack);
  console.error('Unhandled error:', safeMessage, safeStack);

  // Never leak stack traces or internal details to the client on 500 errors
  return res.status(500).json({
    success: false,
    message: 'Internal server error',
  });
}