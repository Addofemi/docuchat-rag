// src/services/embedding.service.ts

import crypto from 'crypto';
import { openaiBreaker } from '../lib/http/openai.breaker';
import { prisma } from '../lib/prisma';
import { cacheGet, cacheSet, CACHE_TTL } from '../lib/cache';
import { appEvents } from '../lib/events';
import { logger } from '../lib/logger';
import { AI_EVENTS } from '../events/ai.events';

const EMBEDDING_MODEL = 'text-embedding-3-small';
const COST_PER_MILLION_TOKENS = 0.02; // $0.02 per 1M tokens for text-embedding-3-small

function contentHash(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function estimateCost(tokensUsed: number): number {
  return (tokensUsed / 1_000_000) * COST_PER_MILLION_TOKENS;
}

// Generate a single 1,536-dim embedding (through circuit breaker + retry)
export async function generateEmbedding(
  text: string,
  meta?: { userId?: string; documentId?: string }
): Promise<number[]> {
  const startTime = Date.now();
  const response: any = await openaiBreaker.fire('/embeddings', {
    model: EMBEDDING_MODEL,
    input: text,
  });

  const embedding: number[] = response.data.data[0].embedding;
  const tokensUsed: number = response.data.usage?.total_tokens ?? 0;

  logger.info('Embedding generated', {
    model: EMBEDDING_MODEL,
    inputLength: text.length,
    dimensions: embedding.length,
    durationMs: Date.now() - startTime,
    tokensUsed,
  });

  if (meta?.userId) {
    appEvents.emit(AI_EVENTS.EMBEDDING_GENERATED, {
      userId: meta.userId,
      documentId: meta.documentId,
      model: EMBEDDING_MODEL,
      tokensUsed,
      costUsd: estimateCost(tokensUsed),
      cached: false,
    });
  }

  return embedding;
}

// Generate embeddings in batches of 100 and sort by index to preserve input order
export async function generateEmbeddings(
  texts: string[],
  meta?: { userId?: string; documentId?: string }
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const BATCH_SIZE = 100;
  const allEmbeddings: number[][] = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const response: any = await openaiBreaker.fire('/embeddings', {
      model: EMBEDDING_MODEL,
      input: batch,
    });

    // OpenAI does not guarantee response order matches input order
    const sorted = response.data.data.sort(
      (a: { index: number }, b: { index: number }) => a.index - b.index
    );

    for (const item of sorted) {
      allEmbeddings.push(item.embedding);
    }

    const tokensUsed: number = response.data.usage?.total_tokens ?? 0;
    logger.info('Embedding batch processed', {
      batchIndex: Math.floor(i / BATCH_SIZE),
      batchSize: batch.length,
      totalTexts: texts.length,
      tokensUsed,
    });

    if (meta?.userId) {
      appEvents.emit(AI_EVENTS.EMBEDDING_GENERATED, {
        userId: meta.userId,
        documentId: meta.documentId,
        model: EMBEDDING_MODEL,
        tokensUsed,
        costUsd: estimateCost(tokensUsed),
        cached: false,
      });
    }
  }

  return allEmbeddings;
}

// Cached single embedding (Redis key: embed:{sha256}, TTL: 7 days)
export async function generateEmbeddingCached(
  text: string,
  meta?: { userId?: string; documentId?: string }
): Promise<number[]> {
  const hash = contentHash(text);
  const cacheKey = `embed:${hash}`;

  const cached = await cacheGet<number[]>(cacheKey);
  if (cached) {
    logger.debug('Embedding cache hit', { hash: hash.substring(0, 12) });
    return cached;
  }

  const embedding = await generateEmbedding(text, meta);
  await cacheSet(cacheKey, embedding, CACHE_TTL.EMBEDDING);
  logger.debug('Embedding cached', { hash: hash.substring(0, 12) });

  return embedding;
}

// Cached batch embedding: only calls OpenAI for texts missing from Redis
export async function generateEmbeddingsBatchCached(
  texts: string[],
  meta?: { userId?: string; documentId?: string }
): Promise<number[][]> {
  const results: (number[] | null)[] = new Array(texts.length).fill(null);
  const uncached: { index: number; text: string }[] = [];

  for (let i = 0; i < texts.length; i++) {
    const hash = contentHash(texts[i]);
    const cached = await cacheGet<number[]>(`embed:${hash}`);
    if (cached) {
      results[i] = cached;
    } else {
      uncached.push({ index: i, text: texts[i] });
    }
  }

  logger.info('Embedding batch cache check', {
    total: texts.length,
    cacheHits: texts.length - uncached.length,
    cacheMisses: uncached.length,
  });

  if (uncached.length > 0) {
    const newEmbeddings = await generateEmbeddings(
      uncached.map((u) => u.text),
      meta
    );

    for (let i = 0; i < uncached.length; i++) {
      const hash = contentHash(uncached[i].text);
      await cacheSet(`embed:${hash}`, newEmbeddings[i], CACHE_TTL.EMBEDDING);
      results[uncached[i].index] = newEmbeddings[i];
    }
  }

  return results as number[][];
}

// Raw SQL writers (required because Prisma uses Unsupported("vector(1536)"))
export async function storeChunkEmbedding(
  chunkId: string,
  embedding: number[]
): Promise<void> {
  const vectorStr = `[${embedding.join(',')}]`;
  await prisma.$executeRaw`
    UPDATE "Chunk"
    SET embedding = ${vectorStr}::vector
    WHERE id = ${chunkId}
  `;
}

export async function storeChunkEmbeddingsBatch(
  chunks: { id: string; embedding: number[] }[]
): Promise<void> {
  await prisma.$transaction(
    chunks.map((chunk) => {
      const vectorStr = `[${chunk.embedding.join(',')}]`;
      return prisma.$executeRaw`
        UPDATE "Chunk"
        SET embedding = ${vectorStr}::vector
        WHERE id = ${chunk.id}
      `;
    })
  );
}