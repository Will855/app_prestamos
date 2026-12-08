import { Request, Response, NextFunction, ErrorRequestHandler } from 'express';
import { config } from '../config/env.js';
import { ApiResponse } from '../types/index.js';

/**
 * Custom Operational Application Error class
 */
export class AppError extends Error {
  public statusCode: number;
  public isOperational: boolean;
  public details?: any;

  constructor(message: string, statusCode: number = 500, details?: any) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.isOperational = true;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Higher-order wrapper to catch asynchronous errors in route handlers
 */
export const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<any>
) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

/**
 * Centralized Global Error Handler Middleware
 * Formats errors uniformly into ApiResponse structure without leaking stack traces in production
 */
export const errorHandler: ErrorRequestHandler = (
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const statusCode = err.statusCode || err.status || 500;
  const isProduction = config.nodeEnv === 'production';

  console.error(`[Unhandled Error] ${req.method} ${req.originalUrl || req.url} - Status ${statusCode}:`, {
    message: err.message,
    name: err.name,
    ...(isProduction ? {} : { stack: err.stack }),
    details: err.details,
  });

  const safeMessage =
    isProduction && !err.isOperational && statusCode >= 500
      ? 'Error interno del servidor'
      : err.message || 'Error interno del servidor';

  const response: ApiResponse<null> = {
    success: false,
    error: safeMessage,
    message: safeMessage,
    ...(err.details && (!isProduction || err.isOperational) ? { details: err.details } : {}),
    ...(!isProduction && err.stack ? { stack: err.stack } : {}),
  };

  res.status(statusCode).json(response);
};
