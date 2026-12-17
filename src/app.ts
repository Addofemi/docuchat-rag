// src/app.ts

// Import event listeners and background workers so they register on startup

import './events/auth.events';
import './events/admin.events';
import './events/document.events';
import './events/cache.events';
import './events/security.events';
import './queues/document.worker';
import './events/ai.events';
import './events/ingestion.events';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { errorHandler } from './middleware/error-handler';
import { bullBoardAdapter } from './config/bull-board';
import { attachFingerprint } from './middleware/fingerprint';
import { sanitizeInput } from './middleware/sanitize'; // Strips XSS/HTML tags from body, query, and params
import { authenticate } from './middleware/authenticate';
import { authLimiter, apiLimiter } from './middleware/rateLimiter';

import { requestLogger } from './middleware/requestLogger';
import { metricsMiddleware } from './middleware/metricsMiddleware';
import { metricsRegistry } from './lib/metrics';
import healthRoutes from './routes/health';

// Import routes
import webhookRoutes from './routes/webhooks';
import { authRoutes } from './routes/auth.routes';
import adminRoutes from './routes/admin';
import documentRoutes from './routes/document';
import chatRoutes from './routes/chat.routes';


export const app = express();

// === 1. SECURITY HEADERS (HELMET + CONTENT SECURITY POLICY) ===
// API-only endpoints never serve HTML/scripts, so lock down CSP to 'none'
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"], // Block all external resources by default
        scriptSrc: ["'none'"],  // Block all scripts
        styleSrc: ["'none'"],   // Block all stylesheets
        imgSrc: ["'none'"],     // Block all images
        connectSrc: ["'self'"], // Only allow connections back to this origin
      },
    },
  })
);

// Relax CSP specifically for /api-docs (Swagger UI uses inline scripts/styles)
app.use(
  '/api-docs',
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
      },
    },
  })
);

// === 2. CORS (ONLY ALLOW TRUSTED FRONTEND ORIGIN) ===
const allowedOrigins = [
  process.env.FRONTEND_URL || 'http://localhost:3001',
];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no Origin header (curl, Postman, mobile apps, server-to-server)
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      }
    },
    credentials: true, // Allow cookies and Authorization headers on cross-origin requests
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'PUT'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400, // Cache browser preflight (OPTIONS) responses for 24 hours
  })
);

// === 3. REQUEST FINGERPRINTING ===
app.use(attachFingerprint);

// === 4. WEBHOOKS (RAW BODY FOR HMAC SIGNATURE VERIFICATION) ===
// Must stay BEFORE express.json() so raw bytes are preserved for HMAC hashing
app.use(
  '/webhooks',
  express.raw({
    type: 'application/json',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  }),
  webhookRoutes
);

// === 5. BODY PARSING & XSS INPUT SANITIZATION ===
app.use(express.json());

app.use(sanitizeInput); // Clean req.body, req.query, and req.params BEFORE validation or routes see them
// === 6. OBSERVABILITY (LOGGING, CORRELATION IDs, METRICS & HEALTH) ===
app.use(requestLogger);      // Assigns X-Correlation-Id and logs request/response lifecycle
app.use(metricsMiddleware);  // Records HTTP request counts & latency histograms

// Prometheus scrape endpoint (no auth required)
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', metricsRegistry.contentType);
  res.send(await metricsRegistry.metrics());
});

// Liveness & readiness probes (/health/live, /health/ready)
app.use(healthRoutes);

// === HEALTH CHECK ===
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// === ROUTES ===
// Public auth routes: IP-based rate limit (10 attempts / 15 min)
app.use('/api/v1/auth', authLimiter, authRoutes);

// Protected API routes: authenticate first so req.user (id + tier) is available to apiLimiter
app.use('/api/v1/admin', authenticate, apiLimiter, adminRoutes);
app.use('/api/v1/documents', authenticate, apiLimiter, documentRoutes);
app.use('/api/v1/conversations', authenticate, apiLimiter, chatRoutes);
app.use('/api/v1/chat', authenticate, apiLimiter, chatRoutes);

// Bull Board queue dashboard
app.use('/admin/queues', bullBoardAdapter.getRouter());

// === ERROR HANDLER (must be last middleware) ===
app.use(errorHandler);