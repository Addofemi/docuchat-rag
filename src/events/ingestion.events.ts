// src/events/ingestion.events.ts
import { appEvents } from '../lib/events';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { documentsProcessed } from '../lib/metrics';

appEvents.on('doc:processed', async (data) => {
  try {
    await prisma.usageLog.create({
      data: {
        userId: data.userId,
        action: 'document_ingested',
        tokens: 0,
        costUsd: 0, // Embedding costs are tracked by ai:embedding-generated
        metadata: JSON.stringify({
          documentId: data.documentId,
          chunkCount: data.chunkCount,
          durationMs: data.durationMs,
          format: data.format,
          pageCount: data.pageCount,
        }),
      },
    });

    documentsProcessed.inc({ status: 'success' });

    logger.info('Ingestion logged', {
      documentId: data.documentId,
      chunkCount: data.chunkCount,
      correlationId: data.correlationId,
    });
  } catch (error) {
    logger.error('Failed to log ingestion', {
      error: (error as Error).message,
      documentId: data.documentId,
    });
  }
});