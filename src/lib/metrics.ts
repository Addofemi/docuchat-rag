// src/lib/metrics.ts
import client from 'prom-client';

// Collect Node.js runtime metrics (event loop lag, heap memory, CPU)
client.collectDefaultMetrics({ prefix: 'docuchat_' });

// Counter: total HTTP requests
export const httpRequestsTotal = new client.Counter({
  name: 'docuchat_http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'path', 'status_code'],
});

// Histogram: HTTP latency distribution (enables p50, p95, p99 percentiles)
export const httpRequestDuration = new client.Histogram({
  name: 'docuchat_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'path'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
});

// Counter: documents processed by the BullMQ worker ('success' | 'failed')
export const documentsProcessed = new client.Counter({
  name: 'docuchat_documents_processed_total',
  help: 'Documents processed by the queue worker',
  labelNames: ['status'],
});

// Gauge: currently running background jobs
export const activeQueueJobs = new client.Gauge({
  name: 'docuchat_active_queue_jobs',
  help: 'Currently active queue jobs',
  labelNames: ['queue'],
});

// Counter: Redis cache hits, misses, and sets
export const cacheOperations = new client.Counter({
  name: 'docuchat_cache_operations_total',
  help: 'Cache operations',
  labelNames: ['operation', 'result'],
});

export const metricsRegistry = client.register;