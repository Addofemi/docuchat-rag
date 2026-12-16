import axios, { AxiosInstance } from 'axios';

export const openaiClient: AxiosInstance = axios.create({
  baseURL: 'https://api.openai.com/v1',
  timeout: 30000, // 30s for AI responses
  headers: {
    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    'Content-Type': 'application/json',
    'User-Agent': 'DocuChat/1.0',
  },
});

// Request interceptor: record start time and log outgoing call
openaiClient.interceptors.request.use((config) => {
  (config as any).metadata = { startTime: Date.now() };
  console.log(`-> OpenAI ${config.method?.toUpperCase()} ${config.url}`);
  return config;
});

// Response interceptor: log latency, warn on low rate-limit budget, normalize errors
openaiClient.interceptors.response.use(
  (response) => {
    const startTime = (response.config as any).metadata?.startTime;
    const duration = startTime ? Date.now() - startTime : 0;

    const remaining = parseInt(
      response.headers['x-ratelimit-remaining-requests'] || '999',
      10
    );
    if (remaining < 50) {
      console.warn(`OpenAI rate limit getting low: ${remaining} remaining`);
    }

    console.log(
      `<- OpenAI ${response.status} ${response.config.url} (${duration}ms)`
    );
    return response;
  },
  (error) => {
    const startTime = error.config?.metadata?.startTime;
    const duration = startTime ? Date.now() - startTime : 0;

    if (error.response) {
      console.error(
        `x OpenAI ${error.response.status} ${error.config?.url} (${duration}ms):`,
        error.response.data
      );
    } else if (error.request) {
      console.error(
        `x OpenAI no response ${error.config?.url} (${duration}ms):`,
        error.message
      );
    } else {
      console.error(`x OpenAI request setup error:`, error.message);
    }

    return Promise.reject(error);
  }
);