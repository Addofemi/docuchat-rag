import { prisma } from '../lib/prisma';
import { NotFoundError } from '../lib/errors';
import { semanticSearch } from './search.service';
import { assembleContext, generateRAGResponse } from './rag.service';
import {
  cacheGet,
  cacheSet,
  cacheDelPattern,
  CACHE_TTL,
} from '../lib/cache';

export async function listConversations(
  userId: string,
  options: { page: number; limit: number }
) {
  const { page, limit } = options;

  // Build a unique cache key per user and pagination state (e.g., conversations:user123:1:20)
  const cacheKey = `conversations:${userId}:${page}:${limit}`;

  // 1. Check Redis cache first (Cache-Aside pattern)
  const cached = await cacheGet<any>(cacheKey);
  if (cached) {
    return cached; // Cache HIT — skip database queries completely
  }

  // 2. Cache MISS — fetch paginated conversations and total count in parallel
  const [conversations, total] = await Promise.all([
    prisma.conversation.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' }, // Most recently active conversations first
      skip: (page - 1) * limit,
      take: limit,
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1, // Only grab the latest message for preview without N+1 queries
          select: {
            content: true,
            role: true,
            createdAt: true,
          },
        },
        _count: {
          select: { messages: true }, // Total message count per conversation
        },
      },
    }),
    prisma.conversation.count({ where: { userId } }),
  ]);

  // Shape the response cleanly before caching and returning
  const result = {
    data: conversations.map((conv) => ({
      id: conv.id,
      title: conv.title,
      messageCount: conv._count.messages,
      lastMessage: conv.messages[0] || null,
      updatedAt: conv.updatedAt,
    })),
    meta: {
      page,
      limit,
      total,
    },
  };

  // 3. Store result in Redis for 2 minutes (CACHE_TTL.CONVERSATION_LIST = 120s)
  await cacheSet(cacheKey, result, CACHE_TTL.CONVERSATION_LIST);

  return result;
}

export async function createConversation(userId: string, title: string) {
  // Insert the new conversation record into PostgreSQL
  const conversation = await prisma.conversation.create({
    data: {
      userId,
      title,
    },
  });

  // Invalidate all cached conversation list pages for this user so the new chat appears immediately
  await cacheDelPattern(`conversations:${userId}:*`);

  return conversation;
}

export async function sendMessage(data: {
  conversationId: string;
  userId: string;
  content: string;
  documentId?: string;
  correlationId?: string;
}) {
  // 1. Verify conversation ownership (and referenced document, if provided)
  const conversation = await prisma.conversation.findFirst({
    where: { id: data.conversationId, userId: data.userId },
  });
  if (!conversation) {
    throw new NotFoundError('Conversation not found');
  }

  if (data.documentId) {
    const doc = await prisma.document.findFirst({
      where: {
        id: data.documentId,
        userId: data.userId,
        deletedAt: null,
      },
    });
    if (!doc) {
      throw new NotFoundError('Document not found');
    }
  }

  // 2. Save user message & load recent history (before calling external APIs)
  const { userMessage, conversationHistory } = await prisma.$transaction(
    async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId: data.conversationId,
          documentId: data.documentId,
          role: 'user',
          content: data.content,
        },
      });

      const history = await tx.message.findMany({
        where: { conversationId: data.conversationId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { role: true, content: true },
      });

      return {
        userMessage: msg,
        conversationHistory: history.reverse(),
      };
    }
  );

  // 3. RAG pipeline — runs OUTSIDE the DB transaction so OpenAI latency doesn't hold DB locks
  const searchResults = await semanticSearch({
    query: data.content,
    userId: data.userId,
    documentId: data.documentId,
    correlationId: data.correlationId,
  });

  const context = assembleContext(searchResults);

  const ragResponse = await generateRAGResponse({
    question: data.content,
    context,
    conversationHistory,
    userId: data.userId,
    conversationId: data.conversationId,
    correlationId: data.correlationId,
  });

  // 4. Save assistant message with tokens, cost & citation metadata, and touch updatedAt
  const assistantMessage = await prisma.$transaction(async (tx) => {
    const msg = await tx.message.create({
      data: {
        conversationId: data.conversationId,
        documentId: data.documentId,
        role: 'assistant',
        content: ragResponse.answer,
        promptTokens: ragResponse.tokensUsed.prompt,
        completionTokens: ragResponse.tokensUsed.completion,
        costUsd: ragResponse.costUsd,
        metadata: JSON.stringify({
          model: ragResponse.model,
          citations: ragResponse.citations,
          contextChunks: context.chunks.length,
        }),
      },
    });

    await tx.conversation.update({
      where: { id: data.conversationId },
      data: { updatedAt: new Date() },
    });

    return msg;
  });

  // Bust cached conversation lists so lastMessage, messageCount, and sort order update immediately
  await cacheDelPattern(`conversations:${data.userId}:*`);

  return {
    userMessage,
    assistantMessage: {
      ...assistantMessage,
      citations: ragResponse.citations,
    },
  };
}