// src/routes/documents.ts

import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requirePermission } from '../middleware/authorize';
import { validate } from '../middleware/validate';
import { prisma } from '../lib/prisma';
import { documentQueue } from '../queues/document.queue';
import {
  listDocumentsSchema,
  createDocumentSchema,
  documentParamsSchema,
} from '../validators/document.validator';
import * as documentService from '../services/document.service';

const router = Router();
router.use(authenticate);

// List documents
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

// Get processing progress for a document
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

// Get a single document
router.get(
  '/:id',
  requirePermission('documents:read'),
  validate(documentParamsSchema),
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

// Upload document & queue background processing (202 Accepted)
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

// Soft-delete document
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