import { prisma } from '../lib/prisma';
import { NotFoundError } from '../lib/errors';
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
}) {
  // If the message references a document, verify it exists and hasn't been soft-deleted
  if (data.documentId) {
    const doc = await prisma.document.findFirst({
      where: { id: data.documentId, deletedAt: null },
    });
    if (!doc) {
      throw new NotFoundError('Document not found');
    }
  }

  // Run all writes inside an ACID transaction so either everything succeeds or nothing is saved
  const result = await prisma.$transaction(async (tx) => {
    // 1. Verify the conversation belongs to this user
    const conversation = await tx.conversation.findFirst({
      where: { id: data.conversationId, userId: data.userId },
    });
    if (!conversation) {
      throw new NotFoundError('Conversation not found');
    }

    // 2. Create the user's message
    const userMessage = await tx.message.create({
      data: {
        conversationId: data.conversationId,
        documentId: data.documentId,
        role: 'user',
        content: data.content,
      },
    });

    // 3. Touch the conversation's updatedAt so it bubbles to the top of the list
    await tx.conversation.update({
      where: { id: data.conversationId },
      data: { updatedAt: new Date() },
    });

    // 4. Placeholder assistant message until Week 4 RAG pipeline
    const assistantMessage = await tx.message.create({
      data: {
        conversationId: data.conversationId,
        documentId: data.documentId,
        role: 'assistant',
        content: 'AI response placeholder (Week 4)',
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
      },
    });

    // 5. Log usage atomically
    await tx.usageLog.create({
      data: {
        userId: data.userId,
        action: 'chat',
        tokens: 0,
        costUsd: 0,
      },
    });

    return { userMessage, assistantMessage };
  });

  // Bust cached conversation lists so lastMessage, messageCount, and sort order update immediately
  await cacheDelPattern(`conversations:${data.userId}:*`);

  return result;
}