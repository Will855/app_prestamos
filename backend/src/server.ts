import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config/env.js';
import { pool } from './config/db.js';
import { requestLogger } from './middlewares/requestLogger.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { requireAuth, requireStaff } from './middlewares/auth.js';
import { adminKycRouter } from './routes/adminKycRoutes.js';
import { adminPaymentRouter } from './routes/adminPaymentRoutes.js';
import { binanceRouter, binanceWebhookRouter } from './routes/binanceRoutes.js';
import { bcvRouter } from './routes/bcvRoutes.js';
import { notificationRouter } from './routes/notificationRoutes.js';
import { p2pRouter } from './routes/p2pRoutes.js';
import { emailRouter } from './routes/emailRoutes.js';
import { frappeRouter } from './routes/frappeRoutes.js';
import { paymentRouter } from './routes/paymentRoutes.js';
import { loanRouter } from './routes/loanRoutes.js';
import { bankAccountRouter } from './routes/bankAccountRoutes.js';
import { staffRouter } from './routes/staffRoutes.js';
import { ApiResponse } from './types/index.js';

const app = express();

// Security middlewares
app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, curl, server-to-server) or matched origins
      if (!origin || config.corsOrigin === '*' || (Array.isArray(config.corsOrigin) && config.corsOrigin.includes(origin))) {
        callback(null, true);
      } else {
        callback(null, true); // Permissive in local development
      }
    },
    credentials: true,
  })
);

// HTTP Request Logger
app.use(requestLogger);

// Capture raw body for Binance Pay cryptographic webhook signature verification
app.use(
  express.json({
    verify: (req: any, _res: any, buf: Buffer) => {
      req.rawBody = buf.toString('utf-8');
    },
    limit: '10mb',
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health check endpoints
app.get(['/health', '/api/health'], async (_req: Request, res: Response) => {
  try {
    const dbRes = await pool.query('SELECT NOW() as now');
    res.json({
      status: 'UP',
      service: 'ubii-lending-backend',
      timestamp: new Date().toISOString(),
      database: 'CONNECTED',
      databaseTime: dbRes.rows[0]?.now,
      environment: config.nodeEnv,
    });
  } catch (err: any) {
    res.status(503).json({
      status: 'DEGRADED',
      database: 'DISCONNECTED',
      error: err.message,
    });
  }
});

// Modular API routes
//
// Politica de acceso:
//   - Publico  : solo lectura de cotizacion BCV y el webhook de Binance Pay
//                (protegido por firma criptografica, no por sesion).
//   - Auth     : requiere un access token valido de Supabase (prestatario).
//   - Staff    : requiere un access token valido de personal (prestamista).
app.use('/api/bcv', bcvRouter);
app.use('/api/binance/webhook', binanceWebhookRouter);
app.use('/api/binance', requireAuth, binanceRouter);
app.use('/api/admin/kyc', requireStaff, adminKycRouter);
app.use('/api/admin/payments', requireStaff, adminPaymentRouter);
app.use('/api/frappe', requireStaff, frappeRouter);
app.use('/api/email', requireStaff, emailRouter);
app.use('/api/staff', staffRouter);
app.use('/api/notifications', requireAuth, notificationRouter);
app.use('/api/p2p', requireAuth, p2pRouter);
app.use('/api/payments', requireAuth, paymentRouter);
app.use('/api/loans', requireAuth, loanRouter);
app.use('/api/bank-accounts', requireAuth, bankAccountRouter);

// 404 Catch-All Handler
app.use((req: Request, res: Response) => {
  const notFoundResponse: ApiResponse<null> = {
    success: false,
    error: `Ruta no encontrada: ${req.method} ${req.originalUrl || req.url}`,
    message: 'Endpoint no encontrado en Ubii Lending API',
  };
  res.status(404).json(notFoundResponse);
});

// Centralized Global Error Handler Middleware
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`=================================================`);
  console.log(`⚡ Ubii Lending API Server corriendo en puerto ${config.port}`);
  console.log(`   Health Check: http://localhost:${config.port}/health`);
  console.log(`   KYC Admin:    http://localhost:${config.port}/api/admin/kyc/pending`);
  console.log(`   BCV Rate:     http://localhost:${config.port}/api/bcv/rate`);
  console.log(`   Binance Pay:  http://localhost:${config.port}/api/binance/create-order`);
  console.log(`   Mailpit UI:   http://localhost:54324`);
  console.log(`=================================================`);
});

// Graceful termination
const shutdown = async () => {
  console.log('Shutting down gracefully...');
  server.close(async () => {
    await pool.end();
    console.log('PostgreSQL connection pool closed.');
    process.exit(0);
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

export default app;
