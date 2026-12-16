// src/middleware/sanitize.ts
import { Request, Response, NextFunction } from 'express';
import xss from 'xss';

// Recursively walks through strings, arrays, and nested objects to strip dangerous HTML/script tags
function sanitizeValue(value: any): any {
  // 1. If the value is a string, strip all HTML tags and completely remove <script>/<style> blocks
  if (typeof value === 'string') {
    return xss(value, {
      whiteList: {},                        // Allow ZERO HTML tags
      stripIgnoreTag: true,                 // Remove any unrecognized tags instead of escaping them
      stripIgnoreTagBody: ['script', 'style'], // Delete the tags AND everything inside them
    });
  }

  // 2. If it's an array, sanitize every item inside it
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }

  // 3. If it's a plain object, recursively sanitize every property value
  if (value && typeof value === 'object') {
    const clean: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      clean[key] = sanitizeValue(value[key]);
    }
    return clean;
  }

  // 4. Numbers, booleans, null, and undefined pass through unchanged
  return value;
}

// Express middleware: cleans req.body, req.query, and req.params BEFORE Zod validation or route handlers run
export function sanitizeInput(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  if (req.body) {
    req.body = sanitizeValue(req.body);
  }

  // In Express 5, req.query and req.params can be getter-only objects, so mutate their keys in place
  if (req.query && typeof req.query === 'object') {
    const cleanQuery = sanitizeValue(req.query);
    for (const key of Object.keys(req.query)) {
      (req.query as Record<string, any>)[key] = cleanQuery[key];
    }
  }

  if (req.params && typeof req.params === 'object') {
    const cleanParams = sanitizeValue(req.params);
    for (const key of Object.keys(req.params)) {
      (req.params as Record<string, any>)[key] = cleanParams[key];
    }
  }

  next();
}