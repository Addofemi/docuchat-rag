// src/services/rag.service.ts
import { SearchResult } from './search.service';
import { openaiBreaker } from '../lib/http/openai.breaker';
import { RAG_SYSTEM_PROMPT } from '../config/prompts';
import { logger } from '../lib/logger';
import { appEvents } from '../lib/events';

export interface Citation {
  index: number; // [1], [2], etc.
  chunkId: string;
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  score: number;
}

export interface AssembledContext {
  chunks: SearchResult[];
  contextText: string;
  totalTokens: number;
  citations: Citation[];
}

export interface RAGResponse {
  answer: string;
  citations: Citation[];
  tokensUsed: {
    prompt: number;
    completion: number;
    total: number;
  };
  costUsd: number;
  model: string;
}

const CONTEXT_TOKEN_BUDGET = 3500;
const CHAT_MODEL = 'gpt-4o';

// Skip chunks adjacent to an already-selected chunk from the same document (avoids overlap waste)
function isRedundant(
  candidate: SearchResult,
  selected: SearchResult[]
): boolean {
  return selected.some(
    (s) =>
      s.documentId === candidate.documentId &&
      Math.abs(s.chunkIndex - candidate.chunkIndex) <= 1
  );
}

export function assembleContext(
  searchResults: SearchResult[]
): AssembledContext {
  const selected: SearchResult[] = [];
  let totalTokens = 0;

  for (const result of searchResults) {
    if (isRedundant(result, selected)) continue;
    if (totalTokens + result.tokenCount > CONTEXT_TOKEN_BUDGET) {
      break;
    }

    selected.push(result);
    totalTokens += result.tokenCount;
  }

  const citations: Citation[] = selected.map((chunk, i) => ({
    index: i + 1,
    chunkId: chunk.chunkId,
    documentId: chunk.documentId,
    documentTitle: chunk.documentTitle,
    chunkIndex: chunk.chunkIndex,
    score: Number(chunk.score),
  }));

  const contextText = selected
    .map(
      (chunk, i) =>
        `[Source ${i + 1}: "${chunk.documentTitle}", Section ${chunk.chunkIndex + 1}]\n${chunk.content}`
    )
    .join('\n\n---\n\n');

  return {
    chunks: selected,
    contextText,
    totalTokens,
    citations,
  };
}

export async function generateRAGResponse(options: {
  question: string;
  context: AssembledContext;
  conversationHistory?: { role: string; content: string }[];
  userId: string;
  conversationId: string;
  correlationId?: string;
}): Promise<RAGResponse> {
  const {
    question,
    context,
    conversationHistory,
    userId,
    conversationId,
    correlationId,
  } = options;

  const messages: { role: string; content: string }[] = [
    { role: 'system', content: RAG_SYSTEM_PROMPT },
  ];

  // Include last 5 exchanges (10 messages) for conversation continuity
  if (conversationHistory && conversationHistory.length > 0) {
    messages.push(...conversationHistory.slice(-10));
  }

  if (context.chunks.length > 0) {
    messages.push({
      role: 'user',
      content: [
        'Here is the relevant context from my documents:',
        context.contextText,
        '---',
        `My question: ${question}`,
      ].join('\n'),
    });
  } else {
    // Explicit empty-context branch to prevent hallucinating from model memory
    messages.push({
      role: 'user',
      content: [
        'No relevant context was found in my documents for this question.',
        `My question: ${question}`,
      ].join('\n'),
    });
  }

  const startTime = Date.now();
  const response: any = await openaiBreaker.fire('/chat/completions', {
    model: CHAT_MODEL,
    messages,
    temperature: 0.1, // Low temperature for factual, grounded answers
    max_tokens: 1500,
  });

  const result = response.data;
  const answer: string = result.choices[0].message.content;
  const usage = result.usage;

  // GPT-4o pricing: $2.50 / 1M input tokens, $10.00 / 1M output tokens
  const costUsd =
    (usage.prompt_tokens / 1_000_000) * 2.5 +
    (usage.completion_tokens / 1_000_000) * 10.0;

  logger.info('RAG response generated', {
    correlationId,
    conversationId,
    model: CHAT_MODEL,
    contextChunks: context.chunks.length,
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
    costUsd: costUsd.toFixed(6),
    durationMs: Date.now() - startTime,
  });

  appEvents.emit('ai:chat-completed', {
    userId,
    conversationId,
    correlationId,
    model: CHAT_MODEL,
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
    costUsd,
  });

  return {
    answer,
    citations: context.citations,
    tokensUsed: {
      prompt: usage.prompt_tokens,
      completion: usage.completion_tokens,
      total: usage.total_tokens,
    },
    costUsd,
    model: CHAT_MODEL,
  };
}