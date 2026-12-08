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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Validates that named route params are well-formed UUIDs (returns HTTP 400 on invalid format).
 */
export const validateUuidParams = (paramNames: string[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    for (const name of paramNames) {
      const val = req.params[name];
      if (!isValidUuid(val)) {
        return next(new AppError(`El parametro '${name}' debe ser un UUID valido.`, 400));
      }
    }
    next();
  };
};

/**
 * Validates that named body fields, when present, are well-formed UUIDs.
 */
export const validateUuidBody = (fieldNames: string[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.body || typeof req.body !== 'object') {
      return next();
    }
    for (const name of fieldNames) {
      const val = req.body[name];
      if (val !== undefined && val !== null && val !== '' && !isValidUuid(val)) {
        return next(new AppError(`El campo '${name}' debe ser un UUID valido.`, 400));
      }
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
