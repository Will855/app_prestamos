import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler.js';

/**
 * Validates that required keys exist in req.body and are non-empty.
 * Optionally runs a custom validator callback returning an error message string if invalid.
 */
export const validateBody = <T = any>(
  requiredFields: (keyof T | string)[],
  customValidator?: (body: T) => string | null
) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.body || typeof req.body !== 'object') {
      return next(new AppError('El cuerpo de la solicitud (body) es requerido y debe ser un objeto JSON válido.', 400));
    }

    const missingFields: string[] = [];
    for (const field of requiredFields) {
      const val = req.body[field as string];
      if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
        missingFields.push(String(field));
      }
    }

    if (missingFields.length > 0) {
      return next(
        new AppError(
          `Campos obligatorios faltantes o vacíos en el payload: ${missingFields.join(', ')}`,
          400,
          { missingFields }
        )
      );
    }

    if (customValidator) {
      const validationError = customValidator(req.body as T);
      if (validationError) {
        return next(new AppError(validationError, 400));
      }
    }

    next();
  };
};

/**
 * Validates that required parameters exist in req.params.
 */
export const validateParams = (requiredParams: string[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const missingParams: string[] = [];

    for (const param of requiredParams) {
      const val = req.params[param];
      if (!val || (typeof val === 'string' && val.trim() === '')) {
        missingParams.push(param);
      }
    }

    if (missingParams.length > 0) {
      return next(
        new AppError(
          `Parámetros de ruta obligatorios faltantes: ${missingParams.join(', ')}`,
          400,
          { missingParams }
        )
      );
    }

    next();
  };
};

/**
 * Validates that required parameters exist in req.query.
 */
export const validateQuery = (requiredQuery: string[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const missingQuery: string[] = [];

    for (const param of requiredQuery) {
      const val = req.query[param];
      if (!val || (typeof val === 'string' && (val as string).trim() === '')) {
        missingQuery.push(param);
      }
    }

    if (missingQuery.length > 0) {
      return next(
        new AppError(
          `Parámetros de consulta (query) obligatorios faltantes: ${missingQuery.join(', ')}`,
          400,
          { missingQuery }
        )
      );
    }

    next();
  };
};
