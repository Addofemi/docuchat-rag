// Import event listeners and background workers so they register on startup
import './events/auth.events';
import './events/admin.events';
import './events/document.events';
import './queues/document.worker';
import webhookRoutes from './routes/webhooks';
import './events/cache.events';

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { errorHandler } from './middleware/error-handler';
import { bullBoardAdapter } from './config/bull-board';

// Import routes
import { authRoutes } from './routes/auth.routes';
import adminRoutes from './routes/admin';
import documentRoutes from './routes/document';
import chatRoutes from './routes/chat.routes';

export const app = express();

// === MIDDLEWARE ===
app.use(helmet());
app.use(cors());
// ... inside middleware setup, BEFORE app.use(express.json()):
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
app.use(express.json());

// === HEALTH CHECK ===
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// === ROUTES ===
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/documents', documentRoutes);
app.use('/api/v1/conversations', chatRoutes);
app.use('/api/v1/chat', chatRoutes);
app.use('/admin/queues', bullBoardAdapter.getRouter());

// === ERROR HANDLER (must be last middleware) ===
app.use(errorHandler);