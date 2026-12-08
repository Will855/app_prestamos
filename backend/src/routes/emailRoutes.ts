import { Router, Request, Response } from 'express';
import { emailService } from '../services/emailService.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { ApiResponse, SendEmailDto } from '../types/index.js';
import { config } from '../config/env.js';
import { requirePermission } from '../middlewares/auth.js';
import { StaffPermission } from '../services/permissionService.js';
import { complianceLimiter } from '../middlewares/rateLimiter.js';

export const emailRouter = Router();

emailRouter.use(requirePermission(StaffPermission.EMAIL_SEND));
emailRouter.use(complianceLimiter);

/**
 * POST /api/email/test
 * Despachar emails de prueba para validar plantillas en Mailpit (solo entorno no productivo)
 */
emailRouter.post(
  '/test',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    if (config.nodeEnv === 'production') {
      throw new AppError('Ruta de prueba deshabilitada en produccion.', 404);
    }
    const { template = 'welcome', to = 'test@ubii.dev', name = 'Carlos Mendoza' } = req.body as SendEmailDto;

    let result;
    switch (template) {
      case 'welcome':
        result = await emailService.sendWelcomeEmail(to, name, 50.0);
        break;
      case 'kyc_approved':
        result = await emailService.sendKycApprovedEmail(to, name, 50.0);
        break;
      case 'kyc_rejected':
        result = await emailService.sendKycRejectedEmail(
          to,
          name,
          'La foto de la cédula presenta reflejos luminosos que impiden leer el número.'
        );
        break;
      case 'disbursement':
        result = await emailService.sendLoanDisbursementEmail(
          to,
          name,
          'UBI-2611-3157',
          50.0,
          44806.12,
          896.12,
          4,
          12.5
        );
        break;
      case 'receipt':
        result = await emailService.sendPaymentReceiptEmail(
          to,
          name,
          1,
          4,
          12.5,
          'PM-9812401',
          3,
          375,
          37.5
        );
        break;
      case 'due_soon':
        result = await emailService.sendInstallmentDueAlertEmail(to, name, 2, 12.5, '14 Nov 2026', 3);
        break;
      default:
        throw new AppError(`Plantilla desconocida: ${template}`, 400);
    }

    const response: ApiResponse = {
      success: true,
      template,
      recipient: to,
      result,
      mailpitUrl: 'http://localhost:54324',
    };

    res.json(response);
  })
);
