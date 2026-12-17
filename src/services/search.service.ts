// src/services/search.service.ts

import { Prisma } from '../../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { generateEmbeddingCached } from './embedding.service';
import { logger } from '../lib/logger';

export interface SearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  content: string;
  chunkIndex: number;
  score: number; // Cosine similarity (0 to 1, higher = more similar)
  tokenCount: number;
}

export async function semanticSearch(options: {
  query: string;
  userId: string;
  documentId?: string;
  topK?: number;
  minScore?: number;
  correlationId?: string;
}): Promise<SearchResult[]> {
  const {
    query,
    userId,
    documentId,
    topK = 10,
    minScore = 0.3,
    correlationId,
  } = options;

  const startTime = Date.now();

  // Step 1: Embed the query using the SHA-256 Redis cache
  const queryEmbedding = await generateEmbeddingCached(query, {
    userId,
    documentId,
  });
  const vectorStr = `[${queryEmbedding.join(',')}]`;

  // Optional filter when searching inside a single document
  const documentFilter = documentId
    ? Prisma.sql`AND d.id = ${documentId}`
    : Prisma.empty;

  // Step 2: Search pgvector with strict ownership and soft-delete filters
  const results = await prisma.$queryRaw<SearchResult[]>`
    SELECT
      c.id AS "chunkId",
      c."documentId",
      d.title AS "documentTitle",
      c.content,
      c.index AS "chunkIndex",
      c."tokenCount",
      1 - (c.embedding <=> ${vectorStr}::vector) AS score
    FROM "Chunk" c
    JOIN "Document" d ON d.id = c."documentId"
    WHERE d."userId" = ${userId}
      AND d."deletedAt" IS NULL
      AND d.status = 'ready'
      AND c.embedding IS NOT NULL
      ${documentFilter}
    ORDER BY c.embedding <=> ${vectorStr}::vector
    LIMIT ${topK}
  `;

  // Filter out low-relevance chunks
  const filtered = results.filter((r) => Number(r.score) >= minScore);

  logger.info('Semantic search completed', {
    query: query.substring(0, 100),
    totalResults: results.length,
    filteredResults: filtered.length,
    topScore: filtered[0]?.score != null ? Number(filtered[0].score).toFixed(4) : undefined,
    durationMs: Date.now() - startTime,
    correlationId,
  });

  return filtered;
}