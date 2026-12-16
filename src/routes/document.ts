// src/routes/document.ts
import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requirePermission } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { conditionalGet } from '../middleware/etag'; // Generates ETag & handles 304 Not Modified
import { prisma } from '../lib/prisma';
import { documentQueue } from '../queues/document.queue';
import {
  listDocumentsSchema,
  createDocumentSchema,
  documentParamsSchema,
} from '../validators/document.validator';
import * as documentService from '../services/document.service';

const router = Router();

// Every document route requires a valid JWT
router.use(authenticate);

// List documents (paginated, filtered, sorted)
router.get(
  '/',
  requirePermission('documents:read'),
  validate(listDocumentsSchema),
  async (req, res, next) => {
    try {
      const result = await documentService.listDocuments(
        req.user!.id,
        req.query as any
      );
      res.json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  }
);

// Get background processing progress for a document (not cached because status changes live)
router.get(
  '/:id/processing-status',
  requirePermission('documents:read'),
  validate(documentParamsSchema),
  async (req, res, next) => {
    try {
      const documentId = req.params.id as string;
      const doc = await prisma.document.findFirst({
        where: { id: documentId, deletedAt: null },
        select: { id: true, status: true, error: true, userId: true },
      });

      if (!doc || doc.userId !== req.user!.id) {
        return res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Document not found' },
        });
      }

      // Check BullMQ queue for live percentage progress if the job is still running
      const jobs = await documentQueue.getJobs(['active', 'waiting']);
      const activeJob = jobs.find((j) => j.data.documentId === documentId);

      res.json({
        success: true,
        data: {
          status: doc.status,
          error: doc.error,
          progress: activeJob ? await activeJob.progress : null,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// Get a single document (uses Redis cache in service + ETag HTTP caching in middleware)
router.get(
  '/:id',
  requirePermission('documents:read'),
  validate(documentParamsSchema),
  conditionalGet('private, no-cache'), // <-- Intercepts res.json() to attach ETag & return 304 if unchanged
  async (req, res, next) => {
    try {
      const doc = await documentService.getDocument(
        req.params.id as string,
        req.user!.id
      );
      res.json({ success: true, data: doc });
    } catch (error) {
      next(error);
    }
  }
);

// Upload document & queue background processing (returns 202 Accepted immediately)
router.post(
  '/',
  requirePermission('documents:create'),
  validate(createDocumentSchema),
  async (req, res, next) => {
    try {
      const result = await documentService.createDocument(
        req.user!.id,
        req.body
      );
      res.status(202).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

// Soft-delete document (triggers doc:deleted event which busts Redis cache)
router.delete(
  '/:id',
  requirePermission('documents:delete'),
  validate(documentParamsSchema),
  async (req, res, next) => {
    try {
      await documentService.deleteDocument(req.params.id as string, req.user!.id);
      res.json({ success: true, data: { message: 'Document deleted' } });
    } catch (error) {
      next(error);
    }
  }
);

export default router;