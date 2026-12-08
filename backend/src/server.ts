import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config/env.js';
import { pool } from './config/db.js';
import { requestLogger } from './middlewares/requestLogger.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { requireAuth, requireStaff } from './middlewares/auth.js';
import { globalLimiter, publicLimiter, authLimiter } from './middlewares/rateLimiter.js';
import { authRouter } from './routes/authRoutes.js';
import { adminKycRouter } from './routes/adminKycRoutes.js';
import { adminPaymentRouter } from './routes/adminPaymentRoutes.js';
import { adminJobsRouter } from './routes/adminJobsRoutes.js';
import './jobs/scheduledJobs.js';
import { startJobs, stopJobs } from './jobs/jobRunner.js';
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
import { adminStaffRouter } from './routes/adminStaffRoutes.js';
import { gamificationRouter } from './routes/gamificationRoutes.js';
import { ApiResponse } from './types/index.js';

const app = express();

// -----------------------------------------------------------------------
// A8 (critico): `trust proxy`.
//
// El backend corre DETRAS de un proxy inverso (nginx en el compose de
// produccion, cloudflared delante). Express, por defecto, no se fia de
// `X-Forwarded-For` y usa la IP del socket: la del proxy. Con todos los
// clientes detras del mismo proxy, `req.ip` es SIEMPRE el mismo, asi que:
//
//   - El limitador global trataria a toda la poblacion como un solo actor
//     (el limite de 300/15 min se agotaba entre todos).
//   - El registro de auditoria guardaria siempre la IP del proxy.
//
// Se declara `1` (un unico proxy de confianza) y no `true`: con `true`
// cualquier cliente podria falsear la cabecera y evadir el rate limiting.
//
// En desarrollo (sin proxy delante) se deja el valor por defecto de Express
// para que `req.ip` sea la IP real del cliente.
// -----------------------------------------------------------------------
const TRUST_PROXY_HOPS = process.env.TRUST_PROXY_HOPS;
if (TRUST_PROXY_HOPS !== undefined && TRUST_PROXY_HOPS !== '') {
  const hops = Number(TRUST_PROXY_HOPS);
  app.set('trust proxy', Number.isFinite(hops) && hops > 0 ? hops : 1);
}

// Security middlewares
app.use(helmet());
// -----------------------------------------------------------------------
// A5: CORS estricto por entorno
//
// Antes el callback hacia `callback(null, true)` en AMBAS ramas: el `else`
// tenia el comentario "Permissive in local development" pero no habia
// ninguna condicion de entorno, asi que cualquier origen podia llamar a
// la API con `credentials: true`.
//
// Ahora:
//   - Sin Origin (curl, apps moviles, server-to-server): se permite. No
//     hay navegador que pueda ser tricked por un origen.
//   - Con Origin en la lista configurada: se permite.
//   - Con Origin desconocido: se RECHAZA (error de CORS).
//   - En produccion, '*' no es valido: la lista debe ser explicita.
// -----------------------------------------------------------------------
const ALLOWED_ORIGINS = Array.isArray(config.corsOrigin)
  ? config.corsOrigin
  : [config.corsOrigin];

const WILDCARD_ALLOWED =
  config.nodeEnv !== 'production' && ALLOWED_ORIGINS.includes('*');

if (config.nodeEnv === 'production' && ALLOWED_ORIGINS.includes('*')) {
  console.warn(
    '[security] CORS_ORIGIN="*" con NODE_ENV=production: cualquier sitio podria ' +
      'llamar a la API. Define los origenes permitidos explicitamente.'
  );
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        // Peticion sin Origin: no hay contexto de navegador.
        callback(null, true);
        return;
      }

      if (WILDCARD_ALLOWED || ALLOWED_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }

      console.warn(`[security] Origen bloqueado por CORS: ${origin}`);
      callback(new Error(`Origen no permitido por CORS: ${origin}`));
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

// -----------------------------------------------------------------------
// A8: Rate limiting
//
// El limitador global se monta SOBRE '/api', es decir ANTES de los routers:
// a esta altura `req.actor` todavia no existe (lo resuelve `requireAuth`
// dentro de cada router). Por eso la clave se deriva del token verificado
// y, en su defecto, de la IP normalizada: dos prestatarios en la misma red
// no deben agotarse el limite del otro.
//
// Los limitadores por endpoint se aplican en cada router, DESPUES de su
// middleware de autenticacion, y ahi si pueden usar el actor resuelto.
// -----------------------------------------------------------------------
app.use('/api', globalLimiter);

// Modular API routes
//
// Politica de acceso:
//   - Publico  : solo lectura de cotizacion BCV y el webhook de Binance Pay
//                (protegido por firma criptografica, no por sesion).
//   - Auth     : requiere un access token valido de Supabase (prestatario).
//   - Staff    : requiere un access token valido de personal (prestamista).
app.use('/api/bcv', publicLimiter, bcvRouter);
app.use('/api/auth', authLimiter, authRouter);
app.use('/api/binance/webhook', publicLimiter, binanceWebhookRouter);
app.use('/api/binance', requireAuth, binanceRouter);
app.use('/api/admin/kyc', requireStaff, adminKycRouter);
app.use('/api/admin/payments', requireStaff, adminPaymentRouter);
// La mesa de control del personal: alta de miembros de mesa (por ejemplo
// oficiales de KYC) y permisos granulares por persona.
app.use('/api/admin/staff', requireStaff, adminStaffRouter);
// A partir de aqui los routers resuelven el acceso por PERMISOS, no por
// lista de roles: el permiso vive en la regla de negocio y se puede
// conceder o quitar a una persona concreta sin tocar el codigo.
app.use('/api/admin/jobs', requireStaff, adminJobsRouter);
app.use('/api/frappe', requireStaff, frappeRouter);
app.use('/api/email', requireStaff, emailRouter);
app.use('/api/staff', staffRouter);
app.use('/api/notifications', requireAuth, notificationRouter);
app.use('/api/p2p', requireAuth, p2pRouter);
app.use('/api/payments', requireAuth, paymentRouter);
app.use('/api/loans', requireAuth, loanRouter);
app.use('/api/bank-accounts', requireAuth, bankAccountRouter);
app.use('/api/gamification', gamificationRouter);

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
  startJobs();
});

// Timeouts HTTP para prevenir ataques Slowloris y sockets colgados
server.requestTimeout = 30000;
server.headersTimeout = 35000;

// Graceful termination
const shutdown = async () => {
  console.log('Shutting down gracefully...');
  stopJobs();
  server.close(async () => {
    await pool.end();
    console.log('PostgreSQL connection pool closed.');
    process.exit(0);
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (reason) => {
  console.error('[fatal] Unhandled Promise Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[fatal] Uncaught Exception:', err);
  shutdown();
});

export default app;
