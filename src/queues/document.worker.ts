// src/queues/document.worker.ts
import { Worker, Job } from 'bullmq';
import { redisConnection } from './connection';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { appEvents } from '../lib/events';
import { extractText, detectFormat } from '../lib/documentExtractor';
import { chunkDocument } from '../lib/chunker';
import {
  generateEmbeddingsBatchCached,
  storeChunkEmbeddingsBatch,
} from '../services/embedding.service';
import { deadLetterQueue } from './dead-letter.queue';
import {
  activeQueueJobs,
  documentsProcessed,
  ingestionDuration,
  chunksPerDocument,
} from '../lib/metrics';

export const worker = new Worker(
  'document-processing',
  async (job: Job) => {
    const { documentId, userId, correlationId } = job.data;
    const startTime = Date.now();

    activeQueueJobs.inc({ queue: 'document-processing' });
    logger.info('Document processing started', {
      correlationId,
      documentId,
      userId,
      attempt: job.attemptsMade + 1,
    });

    await prisma.document.update({
      where: { id: documentId },
      data: { status: 'processing', error: null },
    });

    try {
      // Step 1: Fetch document
      const doc = await prisma.document.findUniqueOrThrow({
        where: { id: documentId },
      });
      await job.updateProgress(5);

      // Step 2: Detect format & extract clean text
      const format = detectFormat(doc.filename);
      const { text, pageCount } = await extractText(doc.content, format);
      await job.updateProgress(15);

      logger.info('Text extracted', {
        correlationId,
        documentId,
        format,
        textLength: text.length,
        pageCount,
      });

      // Step 3: Recursive chunking with overlap
      const chunks = chunkDocument(text, {
        maxTokens: 500,
        overlapTokens: 50,
        minChunkTokens: 50,
      });
      await job.updateProgress(30);

      logger.info('Document chunked', {
        correlationId,
        documentId,
        chunkCount: chunks.length,
        avgTokens: chunks.length
          ? Math.round(
              chunks.reduce((sum, c) => sum + c.tokenEstimate, 0) / chunks.length
            )
          : 0,
      });

      // Step 4: Store chunks idempotently (replace any existing chunks)
      await prisma.$transaction(async (tx) => {
        await tx.chunk.deleteMany({ where: { documentId } });
        if (chunks.length > 0) {
          await tx.chunk.createMany({
            data: chunks.map((chunk) => ({
              documentId,
              index: chunk.index,
              content: chunk.text,
              tokenCount: chunk.tokenEstimate,
            })),
          });
        }
      });
      await job.updateProgress(50);

      // Step 5: Generate embeddings (with SHA-256 Redis caching)
      const chunkTexts = chunks.map((c) => c.text);
      const embeddings = await generateEmbeddingsBatchCached(chunkTexts, {
        userId,
        documentId,
      });
      await job.updateProgress(85);

      // Step 6: Store vectors on Chunk records using raw SQL ::vector cast
      if (chunks.length > 0) {
        const storedChunks = await prisma.chunk.findMany({
          where: { documentId },
          orderBy: { index: 'asc' },
          select: { id: true },
        });

        await storeChunkEmbeddingsBatch(
          storedChunks.map((c, i) => ({
            id: c.id,
            embedding: embeddings[i],
          }))
        );
      }
      await job.updateProgress(95);

      // Step 7: Mark document ready
      await prisma.document.update({
        where: { id: documentId },
        data: {
          status: 'ready',
          chunkCount: chunks.length,
        },
      });
      await job.updateProgress(100);

      const durationMs = Date.now() - startTime;

      // Record Prometheus ingestion metrics
      ingestionDuration.observe({ format }, durationMs / 1000);
      chunksPerDocument.observe(chunks.length);

      appEvents.emit('doc:processed', {
        documentId,
        userId,
        correlationId,
        chunkCount: chunks.length,
        durationMs,
        format,
        pageCount,
      });

      logger.info('Document processing complete', {
        correlationId,
        documentId,
        chunkCount: chunks.length,
        durationMs,
      });

      return { success: true, chunks: chunks.length, durationMs };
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

      logger.error('Document processing failed', {
        correlationId,
        documentId,
        error: (error as Error).message,
        attempt: job.attemptsMade + 1,
      });
      throw error;
    } finally {
      activeQueueJobs.dec({ queue: 'document-processing' });
    }
  },
  {
    connection: redisConnection as any,
    concurrency: 3,
  }
);

worker.on('completed', (job) => {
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