// src/lib/logger.ts
import winston from 'winston';

const isProduction = process.env.NODE_ENV === 'production';

// Redacts sensitive values (Bearer tokens, API keys, passwords, DB URLs) if accidentally logged
const redactSecrets = winston.format((info) => {
  const scrub = (val: unknown): unknown => {
    if (typeof val !== 'string') return val;
    return val
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
      .replace(/sk-[A-Za-z0-9_-]{20,}/g, '[REDACTED]')
      .replace(/password["']?\s*[:=]\s*["']?[^"'\s,}]+/gi, 'password=[REDACTED]')
      .replace(/(postgres(?:ql)?|mysql|mongodb|redis):\/\/[^\s"']+/gi, '[REDACTED_URL]');
  };

  info.message = scrub(info.message);
  for (const key of Object.keys(info)) {
    if (key !== 'level' && key !== 'timestamp' && key !== 'service') {
      info[key] = scrub(info[key]);
    }
  }
  return info;
});

const baseLogger = winston.createLogger({
  // Levels: error (0), warn (1), info (2), http (3), verbose (4), debug (5), silly (6)
  level: isProduction ? 'info' : 'debug',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    redactSecrets(),
    isProduction
      ? winston.format.json() // Structured JSON for production log tools (Datadog, CloudWatch)
      : winston.format.combine(
          winston.format.colorize(),
          winston.format.printf(({ timestamp, level, message, service, ...meta }) => {
            const metaStr = Object.keys(meta).length
              ? ` ${JSON.stringify(meta)}`
              : '';
            return `${timestamp} [${service}] ${level}: ${message}${metaStr}`;
          })
        )
  ),
  defaultMeta: { service: 'docuchat' },
  transports: [new winston.transports.Console()],
});

// Helper so both logger.info('msg', { meta }) and older Pino-style logger.info({ event: 'x' }) work cleanly
function logWithLevel(
  level: 'error' | 'warn' | 'info' | 'http' | 'debug',
  msgOrMeta: string | Record<string, unknown>,
  meta?: Record<string, unknown>
) {
  if (typeof msgOrMeta === 'string') {
    baseLogger.log(level, msgOrMeta, meta || {});
  } else {
    const { message, event, ...rest } = msgOrMeta;
    const text =
      typeof message === 'string'
        ? message
        : typeof event === 'string'
          ? event
          : 'log';
    baseLogger.log(level, text, event ? { event, ...rest } : rest);
  }
}

export const logger = {
  error: (msgOrMeta: string | Record<string, unknown>, meta?: Record<string, unknown>) =>
    logWithLevel('error', msgOrMeta, meta),
  warn: (msgOrMeta: string | Record<string, unknown>, meta?: Record<string, unknown>) =>
    logWithLevel('warn', msgOrMeta, meta),
  info: (msgOrMeta: string | Record<string, unknown>, meta?: Record<string, unknown>) =>
    logWithLevel('info', msgOrMeta, meta),
  http: (msgOrMeta: string | Record<string, unknown>, meta?: Record<string, unknown>) =>
    logWithLevel('http', msgOrMeta, meta),
  debug: (msgOrMeta: string | Record<string, unknown>, meta?: Record<string, unknown>) =>
    logWithLevel('debug', msgOrMeta, meta),
};