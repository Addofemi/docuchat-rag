import CircuitBreaker from 'opossum';
import { openaiClient } from './openai.client';
import { withRetry } from './retry';

async function callOpenAI(path: string, body: any) {
  return withRetry(() => openaiClient.post(path, body));
}

export const openaiBreaker = new CircuitBreaker(callOpenAI, {
  timeout: 35000, // Slightly longer than the 30s Axios client timeout
  errorThresholdPercentage: 50,
  resetTimeout: 30000,
  rollingCountTimeout: 60000,
  rollingCountBuckets: 10,
});

openaiBreaker.fallback(() => {
  throw new Error('OpenAI is temporarily unavailable. Please try again shortly.');
});

openaiBreaker.on('open', () =>
  console.warn('! OpenAI circuit breaker OPENED - requests will fail fast')
);
openaiBreaker.on('halfOpen', () =>
  console.warn('! OpenAI circuit breaker HALF-OPEN - testing recovery')
);
openaiBreaker.on('close', () =>
  console.log('✓ OpenAI circuit breaker CLOSED - normal operation')
);