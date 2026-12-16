import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requirePermission } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import {
  listConversationsSchema,
  createConversationSchema,
  sendMessageSchema,
} from '../validators/conversation.validator';
import * as conversationService from '../services/conversation.service';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermission('conversations:read'),
  validate(listConversationsSchema),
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

router.post(
  '/:id/messages',
  requirePermission('conversations:create'),
  validate(sendMessageSchema),
  async (req, res, next) => {
    try {
      const result = await conversationService.sendMessage({
        conversationId: req.params.id as string,
        userId: req.user!.id,
        content: req.body.content,
        documentId: req.body.documentId,
      });
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

export default router;