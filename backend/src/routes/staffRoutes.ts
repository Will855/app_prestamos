import { Router, Request, Response } from 'express';
import { query } from '../config/db.js';
import { requireStaff, requirePermission } from '../middlewares/auth.js';
import { StaffPermission, getEffectivePermissions } from '../services/permissionService.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { validateBody, validateUuidParams, validateUuidBody } from '../middlewares/validateRequest.js';
import { ApiResponse } from '../types/index.js';
import { disbursementLimiter, collectionLimiter } from '../middlewares/rateLimiter.js';

/**
 * Modulo de personal (prestamista).
 *
 * Contexto acotado del lado del prestamista: el personal opera una cartera
 * propia, origina creditos, registra cobranzas y monitorea la morosidad.
 * Todo el modulo exige una sesion de personal validada por el backend.
 */
export const staffRouter = Router();

staffRouter.use(requireStaff);

/**
 * Registra la accion del personal en la bitacora de no repudio.
 */
async function logStaffAction(
  req: Request,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown>
): Promise<void> {
  try {
    await query(
      `INSERT INTO public.ubii_staff_sessions
         (staff_id, branch_id, action, entity_type, entity_id, details, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        req.actor!.staffId,
        req.actor!.branchId || null,
        action,
        entityType,
        entityId,
        JSON.stringify(details),
        (req.ip || req.socket?.remoteAddress || '').slice(0, 45) || null,
        req.headers['user-agent'] || null,
      ]
    );
  } catch (err: any) {
    console.warn('[StaffAudit] No se pudo registrar la bitacora:', err.message);
  }
}

/**
 * GET /api/staff/me
 * Identidad y rol del prestamista autenticado.
 */
staffRouter.get(
  '/me',
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const staffRes = await query(
      `SELECT s.id, s.full_name, s.email, s.cedula_type, s.cedula_number,
              s.phone, s.role, s.status, s.commission_rate, s.daily_cash_limit,
              b.id AS branch_id, b.code AS branch_code, b.name AS branch_name, b.region
         FROM public.ubii_staff s
         LEFT JOIN public.ubii_branches b ON b.id = s.branch_id
        WHERE s.id = $1`,
      [req.actor!.staffId]
    );

    if (staffRes.rowCount === 0) {
      throw new AppError('El registro de personal no existe o esta inactivo.', 404);
    }

    const s = staffRes.rows[0];

    // Permisos efectivos (rol + excepciones por usuario). La PWA los usa
    // para mostrar SOLO los botones que esta persona puede ejecutar.
    const effective = await getEffectivePermissions(String(req.actor!.staffId));

    const response: ApiResponse = {
      success: true,
      data: {
        id: s.id,
        fullName: s.full_name,
        email: s.email,
        cedula: `${s.cedula_type}-${s.cedula_number}`,
        phone: s.phone,
        role: s.role,
        status: s.status,
        permissions: effective.permissions,
        commissionRate: Number(s.commission_rate),
        dailyCashLimit: Number(s.daily_cash_limit),
        branch: s.branch_id
          ? { id: s.branch_id, code: s.branch_code, name: s.branch_name, region: s.region }
          : null,
      },
    };

    res.json(response);
  })
);

/**
 * GET /api/staff/portfolio
 * Cartera del prestamista: totales, mora y actividad del dia.
 */
staffRouter.get(
  '/portfolio',
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const portfolioRes = await query(
      `SELECT public.get_ubii_staff_portfolio($1) as portfolio`,
      [req.actor!.staffId]
    );

    const response: ApiResponse = {
      success: true,
      data: portfolioRes.rows[0]?.portfolio || {},
    };

    res.json(response);
  })
);

/**
 * GET /api/staff/borrowers
 * Prestatarios de la cartera, con filtro por cedula, telefono o nombre.
 */
staffRouter.get(
  '/borrowers',
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const search = String(req.query.search || '').trim();
    const isSupervisorOrAdmin = ['supervisor', 'admin'].includes(req.actor!.staffRole || '');
    const params: any[] = isSupervisorOrAdmin ? [] : [req.actor!.staffId];
    let filter = isSupervisorOrAdmin
      ? ''
      : `AND EXISTS (
           SELECT 1 FROM public.ubii_loans sl
            WHERE sl.profile_id = p.id AND sl.staff_id = $1
         )`;

    if (search) {
      params.push(`%${search.toLowerCase()}%`);
      filter += `
        AND (LOWER(p.full_name) LIKE $${params.length}
             OR LOWER(p.email) LIKE $${params.length}
             OR p.cedula_number LIKE $${params.length}
             OR p.phone LIKE $${params.length})`;
    }

    const loanScopeCond = isSupervisorOrAdmin ? '' : 'l.staff_id = $1 AND ';
    const instScopeCond = isSupervisorOrAdmin ? '' : 'il.staff_id = $1 AND ';

    const res2 = await query(
      `SELECT p.id AS profile_id, p.full_name, p.cedula_type, p.cedula_number,
              p.phone, p.email, p.occupation, p.monthly_income, p.kyc_status,
              cl.tier, cl.total_limit, cl.available_limit, cl.active_loan_amount,
              cl.credit_score, cl.payment_streak, cl.status AS credit_line_status,
              COUNT(l.id) FILTER (WHERE ${loanScopeCond}l.status IN ('active','overdue')) AS open_loans,
              COALESCE(SUM(l.remaining_amount) FILTER (WHERE ${loanScopeCond}l.status IN ('active','overdue')), 0) AS outstanding,
              (SELECT COUNT(*) FROM public.ubii_installments i
                 JOIN public.ubii_loans il ON il.id = i.loan_id
                WHERE ${instScopeCond}il.profile_id = p.id AND i.status = 'overdue') AS overdue_installments
         FROM public.ubii_profiles p
         LEFT JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id
         LEFT JOIN public.ubii_loans l ON l.profile_id = p.id
        WHERE p.kyc_status = 'approved'
          ${filter}
        GROUP BY p.id, cl.id
        ORDER BY outstanding DESC, p.full_name ASC
        LIMIT 100`,
      params
    );

    const response: ApiResponse = {
      success: true,
      count: res2.rowCount || 0,
      data: res2.rows,
    };

    res.json(response);
  })
);

/**
 * GET /api/staff/borrowers/:profileId
 * Ficha completa del prestatario: creditos, cuotas y pagos.
 */
staffRouter.get(
  '/borrowers/:profileId',
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  validateUuidParams(['profileId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const profileId = String(req.params.profileId);
    const isSupervisorOrAdmin = ['supervisor', 'admin'].includes(req.actor!.staffRole || '');

    if (!isSupervisorOrAdmin) {
      const scopeRes = await query(
        `SELECT 1 FROM public.ubii_loans
          WHERE profile_id = $1 AND staff_id = $2
          LIMIT 1`,
        [profileId, req.actor!.staffId]
      );
      if (scopeRes.rowCount === 0) {
        throw new AppError('No tiene permisos para consultar prestatarios fuera de su cartera.', 403);
      }
    }

    const profileRes = await query(
      `SELECT p.id, p.full_name, p.cedula_type, p.cedula_number, p.phone, p.email,
              p.occupation, p.monthly_income, p.birth_date, p.kyc_status,
              p.created_at,
              cl.tier, cl.total_limit, cl.available_limit, cl.active_loan_amount,
              cl.credit_score, cl.payment_streak, cl.payments_to_next_tier,
              cl.status AS credit_line_status
         FROM public.ubii_profiles p
         LEFT JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id
        WHERE p.id = $1`,
      [profileId]
    );

    if (profileRes.rowCount === 0) {
      throw new AppError('Prestatario no encontrado.', 404);
    }

    const staffLoanFilter = isSupervisorOrAdmin ? '' : ' AND l.staff_id = $2';
    const scopeParams = isSupervisorOrAdmin ? [profileId] : [profileId, req.actor!.staffId];

    const loansRes = await query(
      `SELECT l.id, l.loan_number, l.amount, l.total_amount, l.remaining_amount,
              l.term_weeks, l.status, l.created_at, l.disbursement_method,
              l.disbursement_channel, l.disbursed_at, l.frappe_loan_id
         FROM public.ubii_loans l
        WHERE l.profile_id = $1${staffLoanFilter}
        ORDER BY l.created_at DESC`,
      scopeParams
    );

    const installmentsRes = await query(
      `SELECT i.id, i.loan_id, i.installment_number, i.total_installments,
              i.due_date, i.amount, i.amount_paid, i.status, i.paid_at
         FROM public.ubii_installments i
         JOIN public.ubii_loans l ON l.id = i.loan_id
        WHERE l.profile_id = $1${staffLoanFilter}
        ORDER BY l.created_at DESC, i.installment_number ASC`,
      scopeParams
    );

    const paymentsRes = await query(
      `SELECT pay.id, pay.loan_id, pay.installment_id, pay.amount, pay.payment_method,
              pay.collection_method, pay.bank_origin, pay.reference_number,
              pay.payment_date, pay.status, pay.created_at, pay.field_notes,
              s.full_name AS collected_by_name
         FROM public.ubii_payments pay
         JOIN public.ubii_loans l ON l.id = pay.loan_id
         LEFT JOIN public.ubii_staff s ON s.id = pay.collected_by
        WHERE pay.profile_id = $1${staffLoanFilter}
        ORDER BY pay.created_at DESC
        LIMIT 100`,
      scopeParams
    );

    const response: ApiResponse = {
      success: true,
      data: {
        profile: profileRes.rows[0],
        loans: loansRes.rows,
        installments: installmentsRes.rows,
        payments: paymentsRes.rows,
      },
    };

    res.json(response);
  })
);

/**
 * GET /api/staff/loans
 * Creditos de la cartera con su proxima cuota y estado de mora.
 */
staffRouter.get(
  '/loans',
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const status = String(req.query.status || 'all');

    const params: any[] = [req.actor!.staffId];
    let filter = '';

    if (status !== 'all') {
      params.push(status);
      filter = `AND l.status = $${params.length}`;
    }

    const res2 = await query(
      `SELECT l.id, l.loan_number, l.amount, l.total_amount, l.remaining_amount,
              l.term_weeks, l.status, l.created_at, l.disbursed_at,
              l.disbursement_channel, l.disbursement_bank, l.disbursement_phone,
              l.frappe_loan_id,
              p.id AS profile_id, p.full_name, p.cedula_type, p.cedula_number, p.phone,
              next_i.id AS next_installment_id,
              next_i.installment_number AS next_installment_number,
              next_i.due_date AS next_due_date,
              COALESCE(next_i.amount_due, next_i.amount) AS next_amount,
              next_i.amount AS next_original_amount,
              next_i.status AS next_status,
              (SELECT COUNT(*) FROM public.ubii_installments i
                 JOIN public.ubii_loans il ON il.id = i.loan_id
                WHERE il.id = l.id AND i.status = 'overdue') AS overdue_count
         FROM public.ubii_loans l
         JOIN public.ubii_profiles p ON p.id = l.profile_id
         LEFT JOIN LATERAL (
              SELECT i.id, i.installment_number, i.due_date, i.amount, i.amount_due, i.status
                FROM public.ubii_installments i
               WHERE i.loan_id = l.id AND i.status != 'paid'
               ORDER BY i.installment_number ASC
               LIMIT 1
         ) next_i ON TRUE
        WHERE l.staff_id = $1 ${filter}
        ORDER BY next_i.due_date ASC NULLS LAST, l.created_at DESC
        LIMIT 200`,
      params
    );

    const response: ApiResponse = {
      success: true,
      count: res2.rowCount || 0,
      data: res2.rows,
    };

    res.json(response);
  })
);

/**
 * POST /api/staff/loans/disburse
 * Origina un credito a nombre del prestamista, con su firma en la auditoria.
 */
staffRouter.post(
  '/loans/disburse',
  requirePermission(StaffPermission.LOANS_DISBURSE),
  disbursementLimiter,
  validateBody(['profileId', 'amount', 'termWeeks', 'bankAccountId'], (body) => {
    const amount = Number(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return 'El monto debe ser un numero mayor a 0.';
    }
    const term = Number(body.termWeeks);
    if (!Number.isInteger(term) || term < 1 || term > 12) {
      return 'El plazo debe ser un entero entre 1 y 12 semanas.';
    }
    return null;
  }),
  validateUuidBody(['profileId', 'bankAccountId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const { profileId, amount, termWeeks, bankAccountId } = req.body;
    const channel = String(req.body.channel || 'pago_movil');
    const idempotencyKey =
      req.body.idempotencyKey || req.headers['idempotency-key'] || undefined;

    const profileRes = await query(
      `SELECT p.id, p.full_name, p.kyc_status, cl.available_limit, cl.total_limit, cl.tier
         FROM public.ubii_profiles p
         LEFT JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id
        WHERE p.id = $1`,
      [profileId]
    );

    if (profileRes.rowCount === 0) {
      throw new AppError('Prestatario no encontrado.', 404);
    }

    const profile = profileRes.rows[0];

    if (profile.kyc_status !== 'approved') {
      throw new AppError('El prestatario no tiene la identidad verificada.', 409);
    }

    if (profile.available_limit === null) {
      throw new AppError('El prestatario no tiene linea de credito activa.', 409);
    }

    if (Number(profile.available_limit) < Number(amount)) {
      throw new AppError(
        `El monto solicitado ($${Number(amount).toFixed(2)}) excede el cupo disponible ($${Number(profile.available_limit).toFixed(2)}).`,
        409
      );
    }

    const rpcRes = await query(
      `SELECT public.request_ubii_loan_staff(
                $1::uuid, $2::numeric, $3::integer, $4::uuid,
                $5::varchar, $6::varchar, $7::uuid, $8::uuid, $9::varchar, $10::varchar
              ) as result`,
      [
        profileId,
        Number(amount),
        Number(termWeeks),
        bankAccountId,
        'pago_movil',
        '0102',
        req.actor!.staffId,
        req.actor!.staffId,
        channel,
        idempotencyKey || null,
      ]
    );

    const result = rpcRes.rows[0]?.result;

    if (!result || !result.success) {
      throw new AppError(result?.error || 'No fue posible registrar el credito.', 400);
    }

    await logStaffAction(req, 'DISBURSE_LOAN', 'ubii_loans', result.loanId, {
      profileId,
      amount: Number(amount),
      termWeeks: Number(termWeeks),
      channel,
      loanNumber: result.loanNumber,
    });

    const response: ApiResponse = {
      success: true,
      message: `Credito ${result.loanNumber} otorgado a ${profile.full_name}.`,
      data: result,
    };

    res.status(201).json(response);
  })
);

/**
 * POST /api/staff/collections
 * Registra una cobranza en campo (efectivo) y amortiza la cuota.
 */
staffRouter.post(
  '/collections',
  collectionLimiter,
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  validateBody(['installmentId', 'amount'], (body) => {
    const amount = Number(body.amount);
    if (isNaN(amount) || amount <= 0) {
      return 'El monto debe ser un numero mayor a 0.';
    }
    return null;
  }),
  validateUuidBody(['installmentId']),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    // ------------------------------------------------------------------
    // (B3) La cobranza en campo se registra sobre una CUOTA, no sobre un
    // pago.
    //
    // El prestamista en campo no crea un pago: llega, cobra y registra. El
    // pago lo genera la propia cobranza. La version anterior de esta ruta
    // buscaba un pago existente con ese id, que nunca existia, y la
    // cobranza en campo fallaba siempre.
    // ------------------------------------------------------------------
    const { installmentId, amount } = req.body;
    const method = String(req.body.method || 'efectivo_campo');
    const notes = req.body.notes ? String(req.body.notes) : null;
    const reference = req.body.reference ? String(req.body.reference) : null;
    const rawIdemKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
    const idempotencyKey = rawIdemKey ? String(rawIdemKey).trim() || null : null;

    let result: any;
    try {
      const rpcRes = await query(
        `SELECT public.record_ubii_field_collection(
                  $1::uuid, $2::uuid, $3::numeric, $4::varchar, $5::text, $6::varchar, $7::varchar
                ) as result`,
        [installmentId, req.actor!.staffId, Number(amount), method, notes, reference, idempotencyKey]
      );
      result = rpcRes.rows[0]?.result;
    } catch (err: any) {
      const statusCode = err?.code === '42501' ? 403 : 400;
      throw new AppError(err.message || 'No fue posible registrar la cobranza.', statusCode);
    }

    if (!result || !result.success) {
      throw new AppError(result?.error || 'No fue posible registrar la cobranza.', 400);
    }

    if (!result.idempotent) {
      await logStaffAction(req, 'FIELD_COLLECTION', 'ubii_installments', installmentId, {
        amount: Number(amount),
        method,
        notes,
        paymentId: result.paymentId,
        idempotencyKey,
      });
    }

    const response: ApiResponse = {
      success: true,
      message: result.idempotent
        ? 'Cobranza ya registrada previamente (idempotente).'
        : 'Cobranza registrada y cuota amortizada.',
      data: result,
    };

    res.json(response);
  })
);

/**
 * GET /api/staff/delinquency
 * Morosidad de la cartera: cuotas vencidas con dias de atraso.
 */
staffRouter.get(
  '/delinquency',
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const res2 = await query(
      `SELECT i.id AS installment_id, i.loan_id, i.installment_number,
              i.total_installments, i.due_date, i.amount, i.amount_due, i.status,
              (CURRENT_DATE - i.due_date) AS days_overdue,
              l.loan_number, l.remaining_amount,
              p.id AS profile_id, p.full_name, p.cedula_type, p.cedula_number, p.phone
         FROM public.ubii_installments i
         JOIN public.ubii_loans l ON l.id = i.loan_id
         JOIN public.ubii_profiles p ON p.id = l.profile_id
        WHERE l.staff_id = $1
          AND (
            i.status IN ('overdue', 'due_soon')
            OR (i.status = 'pending_review' AND i.due_date < CURRENT_DATE)
          )
          AND i.due_date <= CURRENT_DATE + INTERVAL '7 days'
        ORDER BY i.due_date ASC
        LIMIT 200`,
      [req.actor!.staffId]
    );

    const response: ApiResponse = {
      success: true,
      count: res2.rowCount || 0,
      data: res2.rows,
    };

    res.json(response);
  })
);

/**
 * GET /api/staff/audit
 * Bitacora de acciones del personal.
 */
staffRouter.get(
  '/audit',
  requirePermission(StaffPermission.STAFF_PORTFOLIO),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const res2 = await query(
      `SELECT ss.id, ss.action, ss.entity_type, ss.entity_id, ss.details,
              ss.ip_address, ss.created_at, s.full_name AS staff_name
         FROM public.ubii_staff_sessions ss
         JOIN public.ubii_staff s ON s.id = ss.staff_id
        WHERE ss.staff_id = $1
        ORDER BY ss.created_at DESC
        LIMIT 100`,
      [req.actor!.staffId]
    );

    const response: ApiResponse = {
      success: true,
      count: res2.rowCount || 0,
      data: res2.rows,
    };

    res.json(response);
  })
);
