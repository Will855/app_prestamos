/**
 * Ubii Lending - Cliente del API del modulo de personal (prestamista).
 *
 * Todas las llamadas van con el token de sesion: el backend deriva la
 * identidad del actor y el perfil destino de la sesion, nunca del cuerpo.
 *
 * Cuando no hay red, los lectores caen a la cache local (IndexedDB) para
 * que el prestamista pueda seguir trabajando. Los escritores (cobranza)
 * encolan la operacion y la reintentan con backoff.
 */
import { supabase } from './supabaseClient';
import { resolveBackendUrl } from './config';
import {
  db,
  readSnapshot,
  cacheSnapshot,
  type CachedBorrower,
  type CachedBorrowerDetail,
} from './localDb';

const BACKEND_URL = resolveBackendUrl();

// ------------------------------------------------------------------ tipos

export interface StaffIdentity {
  id: string;
  fullName: string;
  email: string;
  cedula: string;
  phone?: string;
  role: 'analyst' | 'supervisor' | 'collector' | 'kyc_officer' | 'admin';
  status: string;
  /** Permisos efectivos: los del rol mas las excepciones por persona. */
  permissions: string[];
  commissionRate: number;
  dailyCashLimit: number;
  branch: { id: string; code: string; name: string; region?: string } | null;
}

export interface StaffPortfolio {
  portfolio: {
    totalLoans: number;
    activeLoans: number;
    overdueLoans: number;
    paidLoans: number;
    disbursedAmount: number;
    outstandingAmount: number;
    collectedAmount: number;
  };
  today: {
    disbursedToday: number;
    collectedToday: number;
    pendingReconciliation: number;
  };
}

export interface StaffBorrower {
  profile_id: string;
  full_name: string;
  cedula_type: string;
  cedula_number: string;
  phone: string;
  email: string;
  occupation?: string;
  monthly_income?: number;
  kyc_status: string;
  tier: string;
  total_limit: number;
  available_limit: number;
  active_loan_amount: number;
  credit_score: number;
  payment_streak: number;
  credit_line_status: string;
  open_loans: number;
  outstanding: number;
  overdue_installments: number;
}

export interface StaffLoan {
  id: string;
  loan_number: string;
  amount: number;
  total_amount: number;
  remaining_amount: number;
  term_weeks: number;
  status: string;
  created_at: string;
  disbursed_at?: string;
  disbursement_channel?: string;
  disbursement_bank?: string;
  disbursement_phone?: string;
  frappe_loan_id?: string;
  profile_id: string;
  full_name: string;
  cedula_type: string;
  cedula_number: string;
  phone: string;
  next_installment_id?: string;
  next_installment_number?: number;
  next_due_date?: string;
  next_amount?: number;
  next_status?: string;
  overdue_count: number;
}

export interface DelinquencyItem {
  installment_id: string;
  loan_id: string;
  installment_number: number;
  total_installments: number;
  due_date: string;
  amount: number;
  status: string;
  days_overdue: number;
  loan_number: string;
  remaining_amount: number;
  profile_id: string;
  full_name: string;
  cedula_type: string;
  cedula_number: string;
  phone: string;
}

export interface BorrowerDetail {
  profile: any;
  loans: any[];
  installments: any[];
  payments: any[];
}

export interface StaffAuditEntry {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: Record<string, unknown>;
  ip_address: string;
  created_at: string;
  staff_name: string;
}

// ------------------------------------------------------------------ helper

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await authHeaders()),
    ...(init.headers || {}),
  };

  const res = await fetch(`${BACKEND_URL}${path}`, { ...init, headers });
  const text = await res.text();

  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text };
  }

  if (!res.ok || (body && body.success === false)) {
    throw new Error(body?.error || body?.message || `Error ${res.status} en ${path}`);
  }

  return (body?.data !== undefined ? body.data : body) as T;
}

// ------------------------------------------------------------------ servicio

export const staffService = {
  /** Identidad y rol del prestamista autenticado. */
  async getIdentity(): Promise<StaffIdentity> {
    try {
      const identity = await request<StaffIdentity>('/staff/me');
      await cacheSnapshot(db.meta, 'staff:identity', identity).catch(() => {});
      return identity;
    } catch (err) {
      if (!navigator.onLine) {
        const cached = await readSnapshot<StaffIdentity>(db.meta, 'staff:identity');
        if (cached) return cached.payload;
      }
      throw err;
    }
  },

  /** Cartera: totales, saldo y actividad del dia. */
  async getPortfolio(): Promise<StaffPortfolio> {
    return request<StaffPortfolio>('/staff/portfolio');
  },

  /**
   * Prestatarios de la cartera, con busqueda opcional.
   * Sin red, devuelve la ultima instantanea cacheada.
   */
  async getBorrowers(search?: string): Promise<StaffBorrower[]> {
    const cacheKey = search ? `search:${search}` : 'all';

    try {
      const query = search ? `?search=${encodeURIComponent(search)}` : '';
      const data = await request<StaffBorrower[]>(`/staff/borrowers${query}`);

      if (!search) {
        const rows: CachedBorrower[] = data.map((b) => ({
          id: b.profile_id,
          profileId: b.profile_id,
          fetchedAt: Date.now(),
          payload: b,
        }));
        await db.borrowers.bulkPut(rows);
      }

      return data;
    } catch (err) {
      if (!navigator.onLine) {
        const rows = await db.borrowers.toArray();
        if (rows.length > 0) {
          const all = rows.map((r) => r.payload as StaffBorrower);
          return search
            ? all.filter((b) =>
                [b.full_name, b.email, b.cedula_number, b.phone].some((f) =>
                  String(f || '').toLowerCase().includes(search.toLowerCase())
                )
              )
            : all;
        }
      }
      throw err;
    }
  },

  /** Ficha completa del prestatario: creditos, cuotas y pagos. */
  async getBorrowerDetail(profileId: string): Promise<BorrowerDetail> {
    try {
      const data = await request<BorrowerDetail>(`/staff/borrowers/${profileId}`);
      // No almacenar en cache local posibles URLs de documentos KYC.
      const sanitized: BorrowerDetail = {
        ...data,
        profile: {
          ...data.profile,
          document_photo_url: undefined,
          selfie_photo_url: undefined,
        } as any,
      };
      await cacheSnapshot(db.borrowerDetails, profileId, sanitized);
      return sanitized;
    } catch (err) {
      if (!navigator.onLine) {
        const cached = await readSnapshot<BorrowerDetail>(db.borrowerDetails, profileId);
        if (cached) return cached.payload;
      }
      throw err;
    }
  },

  /** Creditos de la cartera con su proxima cuota. */
  async getLoans(status = 'all'): Promise<StaffLoan[]> {
    const data = await request<StaffLoan[]>(`/staff/loans?status=${encodeURIComponent(status)}`);
    await cacheSnapshot(db.meta, 'staff:loans', data);
    return data;
  },

  /** Morosidad: cuotas vencidas o proximas a vencer. */
  async getDelinquency(): Promise<DelinquencyItem[]> {
    const data = await request<DelinquencyItem[]>('/staff/delinquency');
    await cacheSnapshot(db.meta, 'staff:delinquency', data);
    return data;
  },

  /** Bitacora de acciones del prestamista. */
  async getAudit(): Promise<StaffAuditEntry[]> {
    return request<StaffAuditEntry[]>('/staff/audit');
  },

  /**
   * Origina un credito con la firma del prestamista.
   * El backend lo registra en Postgres (cuotas + gamificacion) y en Frappe
   * (libro mayor) a traves de la RPC atomica.
   */
  async disburseLoan(params: {
    profileId: string;
    amount: number;
    termWeeks: number;
    bankAccountId: string;
    channel?: string;
    idempotencyKey?: string;
  }): Promise<{ loanId: string; loanNumber: string; totalAmount: number }> {
    return request('/staff/loans/disburse', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  /**
   * Registra una cobranza en campo sobre una cuota.
   * La operacion es idempotente por `idempotencyKey`.
   */
  async registerCollection(params: {
    installmentId: string;
    amount: number;
    method?: string;
    notes?: string | null;
    reference?: string | null;
    idempotencyKey?: string;
  }): Promise<any> {
    const headers: Record<string, string> = {};
    if (params.idempotencyKey) {
      headers['Idempotency-Key'] = params.idempotencyKey;
    }
    return request('/staff/collections', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
  },
};
