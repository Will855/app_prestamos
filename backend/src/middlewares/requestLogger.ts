import { Request, Response, NextFunction } from 'express';

/**
 * HTTP Request Logger Middleware
 * Logs incoming requests with method, url, HTTP status code and response duration in ms.
 */
export const requestLogger = (req: Request, res: Response, next: NextFunction): void => {
  const startTime = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - startTime;
    const statusCode = res.statusCode;

    // ANSI color coding according to HTTP status code family
    let statusColor = '\x1b[32m'; // Green (2xx)
    if (statusCode >= 500) {
      statusColor = '\x1b[31m'; // Red (5xx)
    } else if (statusCode >= 400) {
      statusColor = '\x1b[33m'; // Yellow (4xx)
    } else if (statusCode >= 300) {
      statusColor = '\x1b[36m'; // Cyan (3xx)
    }

    const resetColor = '\x1b[0m';
    const timestamp = new Date().toISOString();

    console.log(
      `[HTTP] ${timestamp} | ${req.method.padEnd(6)} ${req.originalUrl || req.url} | ${statusColor}${statusCode}${resetColor} | ${duration}ms`
    );
  });

  next();
};
