import { z } from 'zod';

export const listConversationsSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const createConversationSchema = z.object({
  body: z.object({
    title: z.string().min(1).max(255),
  }),
});

export const sendMessageSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
  body: z.object({
    content: z.string().min(1),
    documentId: z.string().min(1).optional(),
  }),
});