// src/events/ai.events.ts
import { appEvents } from '../lib/events';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';

export const AI_EVENTS = {
  EMBEDDING_GENERATED: 'ai:embedding-generated',
} as const;

// Listens for embedding generation events and records token/cost usage in UsageLog
appEvents.on(AI_EVENTS.EMBEDDING_GENERATED, async (data) => {
  try {
    await prisma.usageLog.create({
      data: {
        userId: data.userId,
        action: 'embedding_generated',
        tokens: data.tokensUsed ?? 0,
        costUsd: data.costUsd ?? 0,
        metadata: JSON.stringify({
          documentId: data.documentId,
          model: data.model,
          cached: data.cached ?? false,
        }),
      },
    });
  } catch (error) {
    logger.error('Failed to log embedding usage', {
      error: (error as Error).message,
      userId: data.userId,
      documentId: data.documentId,
    });
  }
});

appEvents.on('ai:chat-completed', async (data) => {
  try {
    await prisma.usageLog.create({
      data: {
        userId: data.userId,
        action: 'chat_completed',
        tokens: (data.promptTokens ?? 0) + (data.completionTokens ?? 0),
        costUsd: data.costUsd ?? 0,
        metadata: JSON.stringify({
          conversationId: data.conversationId,
          correlationId: data.correlationId,
          model: data.model,
          promptTokens: data.promptTokens,
          completionTokens: data.completionTokens,
        }),
      },
    });
  } catch (error) {
    logger.error('Failed to log chat completion usage', {
      error: (error as Error).message,
      userId: data.userId,
      conversationId: data.conversationId,
    });
  }
});