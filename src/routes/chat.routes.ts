// src/routes/chat.routes.ts
import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requirePermission } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { conditionalGet } from '../middleware/etag'; // Generates ETag & handles 304 Not Modified
import { chatLimiter } from '../middleware/rateLimiter'; // Limits AI/chat queries per minute by user tier
import {
  listConversationsSchema,
  createConversationSchema,
  sendMessageSchema,
} from '../validators/conversation.validator';
import * as conversationService from '../services/conversation.service';

const router = Router();

// Every chat/conversation route requires a valid JWT
router.use(authenticate);

// List user's conversations (uses Redis cache in service + ETag HTTP caching in middleware)
router.get(
  '/',
  requirePermission('conversations:read'),
  validate(listConversationsSchema),
  conditionalGet('private, no-cache'), // Attaches ETag & returns 304 if conversation list hasn't changed
  async (req, res, next) => {
    try {
      const result = await conversationService.listConversations(
        req.user!.id,
        req.query as any
      );
      res.json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  }
);

// Create a new conversation (busts cached conversation list in service)
router.post(
  '/',
  requirePermission('conversations:create'),
  validate(createConversationSchema),
  async (req, res, next) => {
    try {
      const conversation = await conversationService.createConversation(
        req.user!.id,
        req.body.title
      );
      res.status(201).json({ success: true, data: conversation });
    } catch (error) {
      next(error);
    }
  }
);

// Send a message inside a conversation (rate-limited per minute by tier, runs atomically, busts cache)
router.post(
  '/:id/messages',
  chatLimiter,                          // Stacks on top of apiLimiter (10/min free, 30/min pro, 100/min enterprise)
  requirePermission('conversations:create'),
  validate(sendMessageSchema),
  async (req, res, next) => {
    try {
      const result = await conversationService.sendMessage({
        conversationId: req.params.id as string,
        userId: req.user!.id,
        content: req.body.content,
        documentId: req.body.documentId,
        correlationId: req.correlationId,
      });
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

export default router;