// src/queues/document.worker.ts
import { Worker, Job } from 'bullmq';
import { redisConnection } from './connection';
import { prisma } from '../lib/prisma';
import { appEvents } from '../lib/events';
import { splitIntoChunks, estimateTokens } from '../lib/chunker';
import { deadLetterQueue } from './dead-letter.queue';
import { logger } from '../lib/logger';
import { activeQueueJobs, documentsProcessed } from '../lib/metrics';

export const worker = new Worker(
  'document-processing',
  async (job: Job) => {
    const { documentId, userId, correlationId } = job.data;

    // Track active job count (goes up when job starts, down in finally)
    activeQueueJobs.inc({ queue: 'document-processing' });
    logger.info('Processing document', {
      correlationId,
      documentId,
      jobId: job.id,
      attempt: job.attemptsMade + 1,
    });

    try {
      const doc = await prisma.document.findUniqueOrThrow({
        where: { id: documentId },
      });

      await prisma.document.update({
        where: { id: documentId },
        data: { status: 'processing', error: null },
      });

      await job.updateProgress(10);

      const chunks = splitIntoChunks(doc.content, 500);
      await job.updateProgress(40);

      await prisma.$transaction(async (tx) => {
        await tx.chunk.deleteMany({ where: { documentId } });
        await tx.chunk.createMany({
          data: chunks.map((text, index) => ({
            documentId,
            index,
            content: text,
            tokenCount: estimateTokens(text),
          })),
        });

        await tx.document.update({
          where: { id: documentId },
          data: { status: 'ready', chunkCount: chunks.length },
        });
      });

      await job.updateProgress(100);

      appEvents.emit('doc:processed', {
        documentId,
        userId,
        chunkCount: chunks.length,
      });

      return { success: true, chunks: chunks.length };
    } catch (error) {
      if (job.attemptsMade >= (job.opts.attempts ?? 3) - 1) {
        await prisma.document.update({
          where: { id: documentId },
          data: {
            status: 'failed',
            error: (error as Error).message,
          },
        });
      }
      throw error;
    } finally {
      // Always decrement the gauge whether the job succeeded or failed
      activeQueueJobs.dec({ queue: 'document-processing' });
    }
  },
  {
    connection: redisConnection as any,
    concurrency: 3,
  }
);

worker.on('completed', (job) => {
  documentsProcessed.inc({ status: 'success' });
  logger.info('Document job completed', {
    jobId: job.id,
    correlationId: job.data?.correlationId,
    documentId: job.data?.documentId,
    chunks: job.returnvalue?.chunks,
  });
});

worker.on('failed', async (job, error) => {
  documentsProcessed.inc({ status: 'failed' });
  logger.error('Document job failed', {
    jobId: job?.id,
    correlationId: job?.data?.correlationId,
    documentId: job?.data?.documentId,
    attempt: job?.attemptsMade,
    error: error.message,
  });

  if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
    logger.error('Document job permanently failed; moving to DLQ', {
      jobId: job.id,
      correlationId: job.data?.correlationId,
      documentId: job.data?.documentId,
    });
    await deadLetterQueue.add('failed-document', {
      originalJobId: job.id,
      originalQueue: 'document-processing',
      data: job.data,
      error: error.message,
      failedAt: new Date().toISOString(),
    });
  }
});

worker.on('error', (error) => {
  logger.error('Worker error', { error: error.message });
});