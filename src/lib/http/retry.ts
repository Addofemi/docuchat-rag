import { AxiosError } from 'axios';

function isRetryable(error: AxiosError): boolean {
  // No response = network drop or timeout -> transient
  if (!error.response) return true;

  const status = error.response.status;
  return status === 408 || status === 429 || status >= 500;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<T> {
  const { maxAttempts = 3, baseDelayMs = 1000 } = options;
  let lastError: any;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;

      if (!(error instanceof AxiosError) || !isRetryable(error)) {
        throw error; // Permanent failure (e.g., 400, 401, 403, 404)
      }

      if (attempt === maxAttempts) {
        throw error; // Out of retries
      }

      const retryAfter = error.response?.headers['retry-after'];
      const delayMs = retryAfter
        ? parseInt(retryAfter, 10) * 1000
        : baseDelayMs * Math.pow(2, attempt - 1);

      console.warn(
        `Attempt ${attempt} failed, retrying in ${delayMs}ms:`,
        error.message
      );
      await delay(delayMs);
    }
  }

  throw lastError;
}