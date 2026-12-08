import { supabase } from './supabaseClient';
import { resolveBackendUrl } from './config';

const BACKEND_URL = resolveBackendUrl();

/**
 * Wrapper de fetch que adjunta el access token de la sesion de Supabase.
 *
 * El backend exige `Authorization: Bearer <token>` en toda ruta protegida, y
 * deriva el perfil del actor del token en vez de confiar en el cuerpo.
 */
const authFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;

    const headers = new Headers(init.headers || {});
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (!headers.has('Content-Type') && typeof init.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }

    return await fetch(input, { ...init, headers });
  } catch (err) {
    console.warn('[apiService] No fue posible adjuntar el token de sesion:', err);
    return fetch(input, init);
  }
};

export interface BcvRateResponse {
  success: boolean;
  rate: number;
  currency: string;
  source: string;
  lastUpdated: string;
  fromCache: boolean;
}

/**
 * Plan de pagos devuelto por el backend.
 *
 * El simulador muestra estos valores tal cual: si la PWA calculase, sus
 * numeros podrian divergir de los que se cobran.
 */
export interface LoanQuote {
  tier: string;
  interestRate: number;
  interestPeriod: string;
  months: number;
  principal: number;
  totalInterest: number;
  totalAmount: number;
  weeklyInstallment: number;
  termWeeks: number;
  installments: Array<{
    number: number;
    dueDate: string;
    amount: number;
  }>;
}

export interface IgtfCalculationResponse {
  success: boolean;
  baseAmountUSD: number;
  paymentMethod: string;
  isForeignCurrency: boolean;
  igtfPercentage: number;
  igtfAmountUSD: number;
  totalAmountUSD: number;
  bcvRate: number;
  totalAmountVES: number;
  lastUpdatedBcv: string;
  legalNote: string;
}

export interface P2PRecipient {
  id: string;
  fullName: string;
  cedula: string;
  phone: string;
  email: string;
  isVerified: boolean;
}

export interface InAppNotification {
  id: string;
  profile_id: string;
  type: string;
  category: 'payments' | 'loans' | 'security' | 'general';
  title: string;
  message: string;
  action_url?: string;
  read: boolean;
  created_at: string;
}

export interface StaffPermissionRow {
  staff_id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  permissions: string[];
  granted: string[];
  revoked: string[];
}

export interface PermissionCatalog {
  catalog: Record<string, string>;
  roles: Record<string, string[]>;
}

export interface PendingKycItem {
  verification_id: string;
  profile_id: string;
  cedula_type: string;
  cedula_number: string;
  first_name: string;
  last_name: string;
  full_name: string;
  phone: string;
  email: string;
  occupation: string;
  monthly_income: string;
  birth_date?: string;
  kyc_status: string;
  document_photo_url: string | null;
  selfie_photo_url: string | null;
  submitted_at: string;
  total_limit: string;
  tier: string;
}

export interface PendingPaymentItem {
  payment_id: string;
  loan_id: string;
  profile_id: string;
  amount: string;
  payment_method: string;
  bank_origin: string;
  reference_number: string;
  payment_date: string;
  status: string;
  created_at: string;
  user_full_name: string;
  cedula_type: string;
  cedula_number: string;
  user_phone: string;
  user_email: string;
  loan_number: string;
  loan_remaining_amount: string;
  installment_id: string;
  installment_number: number;
  total_installments: number;
  installment_due_date: string;
}

export const apiService = {
  /**
   * 1. Consultar Tasa Oficial BCV
   */
  async getBcvRate(): Promise<BcvRateResponse> {
    try {
      const res = await authFetch(`${BACKEND_URL}/bcv/rate`);
      if (!res.ok) throw new Error('Error al obtener tasa BCV');
      return await res.json();
    } catch {
      // Fallback si el backend está desconectado temporalmente
      return {
        success: true,
        rate: 896.12,
        currency: 'USD/VES',
        source: 'local_fallback',
        lastUpdated: new Date().toISOString(),
        fromCache: true,
      };
    }
  },

  /**
   * 2. Cálculo transparente de IGTF (3%)
   */
  async calculateIgtf(amountUSD: number, paymentMethod: string): Promise<IgtfCalculationResponse> {
    try {
      const res = await authFetch(`${BACKEND_URL}/bcv/calculate-igtf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountUSD, paymentMethod }),
      });
      if (!res.ok) throw new Error('Error en cálculo de IGTF');
      return await res.json();
    } catch {
      const isForeign = ['binance_usdt', 'usd_cash', 'zelle'].includes(paymentMethod);
      const igtfAmount = isForeign ? Number((amountUSD * 0.03).toFixed(2)) : 0;
      const total = Number((amountUSD + igtfAmount).toFixed(2));
      return {
        success: true,
        baseAmountUSD: amountUSD,
        paymentMethod,
        isForeignCurrency: isForeign,
        igtfPercentage: isForeign ? 3 : 0,
        igtfAmountUSD: igtfAmount,
        totalAmountUSD: total,
        bcvRate: 896.12,
        totalAmountVES: Number((total * 896.12).toFixed(2)),
        lastUpdatedBcv: new Date().toISOString(),
        legalNote: isForeign ? 'Aplica alícuota del 3% IGTF' : 'Operación en Bolívares exenta de IGTF',
      };
    }
  },

  /**
   * 3. Búsqueda de beneficiario P2P en tiempo real
   */
  async lookupP2pRecipient(identifier: string): Promise<P2PRecipient | null> {
    const res = await authFetch(`${BACKEND_URL}/p2p/lookup-recipient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier }),
    });

    const data = await res.json();
    if (!res.ok || !data.found) {
      throw new Error(data.error || 'Beneficiario no encontrado.');
    }
    return data.recipient;
  },

  /**
   * 4. Enviar transferencia P2P atómica con Idempotencia
   */
  async transferP2p(params: {
    senderProfileId: string;
    recipientProfileId: string;
    amountUSD: number;
    note?: string;
    idempotencyKey?: string;
  }) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.idempotencyKey) {
      headers['Idempotency-Key'] = params.idempotencyKey;
    }

    const res = await authFetch(`${BACKEND_URL}/p2p/transfer`, {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al ejecutar transferencia P2P.');
    }
    return data;
  },

  /**
   * 5. Crear orden Binance Pay
   */
  async createBinanceOrder(params: {
    amount: number;
    currency?: string;
    description?: string;
    orderId?: string;
    profileId?: string;
    loanId?: string;
    installmentId?: string;
  }) {
    const res = await authFetch(`${BACKEND_URL}/binance/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al generar orden Binance Pay.');
    }
    return data;
  },

  /**
   * 6. Retiro / Envío a Binance Pay
   */
  async binancePayout(params: {
    profileId: string;
    recipientType: 'UID' | 'PAY_ID' | 'EMAIL';
    recipientValue: string;
    amount: number;
    note?: string;
  }) {
    const res = await authFetch(`${BACKEND_URL}/binance/payout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al procesar retiro Binance Pay.');
    }
    return data;
  },

  /**
   * 6.1 Consultar estado de orden Binance Pay
   */
  async getBinanceOrderStatus(orderId: string) {
    const res = await authFetch(`${BACKEND_URL}/binance/order/${encodeURIComponent(orderId)}`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al consultar orden de Binance Pay.');
    }
    return data.data;
  },

  /**
   * 6.2 Generar solicitud de cobro por QR dinámico
   */
  async createQrPaymentRequest(params: {
    profileId: string;
    amountUSD: number;
    concept?: string;
    expiresInMinutes?: number;
  }) {
    const res = await authFetch(`${BACKEND_URL}/p2p/qr/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al generar cobro QR.');
    }
    return data.data;
  },

  /**
   * 6.3 Liquidar solicitud de cobro QR con bloqueo FOR UPDATE
   */
  async fulfillQrPaymentRequest(params: {
    requestId: string;
    payerProfileId: string;
  }) {
    const res = await authFetch(`${BACKEND_URL}/p2p/qr/fulfill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al liquidar cobro QR.');
    }
    return data.data;
  },

  /**
   * 7. Centro de Notificaciones In-App
   */
  async getNotifications(profileId: string, category?: string): Promise<{ notifications: InAppNotification[]; unreadCount: number }> {
    try {
      const url = category && category !== 'all'
        ? `${BACKEND_URL}/notifications/${profileId}?category=${category}`
        : `${BACKEND_URL}/notifications/${profileId}`;

      const res = await authFetch(url);
      if (!res.ok) throw new Error('Error al obtener notificaciones');
      const data = await res.json();
      return {
        notifications: data.data || [],
        unreadCount: data.unreadCount || 0,
      };
    } catch {
      return { notifications: [], unreadCount: 0 };
    }
  },

  async markNotificationRead(id: string, profileId?: string) {
    try {
      await authFetch(`${BACKEND_URL}/notifications/${id}/read`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      });
    } catch (e) {
      console.warn('Error marking notification read:', e);
    }
  },

  async markAllNotificationsRead(profileId: string) {
    try {
      await authFetch(`${BACKEND_URL}/notifications/mark-all-read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      });
    } catch (e) {
      console.warn('Error marking all notifications read:', e);
    }
  },

  async registerPushSubscription(profileId: string, subscription: any) {
    try {
      const res = await authFetch(`${BACKEND_URL}/notifications/push-subscription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId, subscription }),
      });
      return await res.json();
    } catch (e) {
      console.warn('Error registering push subscription:', e);
      return { success: false };
    }
  },

  /**
   * 8. Mesa de Control: Admin KYC
   */
  async getPendingKyc(): Promise<PendingKycItem[]> {
    const res = await authFetch(`${BACKEND_URL}/admin/kyc/pending`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al obtener solicitudes KYC');
    }
    return data.data || [];
  },

  async approveKyc(profileId: string, notes?: string, reviewerId?: string, riskScore: number = 10) {
    const res = await authFetch(`${BACKEND_URL}/admin/kyc/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId, notes, reviewerId, riskScore }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al aprobar KYC');
    }
    return data;
  },

  async rejectKyc(profileId: string, reason: string, reviewerId?: string) {
    const res = await authFetch(`${BACKEND_URL}/admin/kyc/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId, reason, reviewerId }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al rechazar KYC');
    }
    return data;
  },

  /**
   * 9. Mesa de Control: Admin Conciliación de Pagos
   */
  async getPendingPayments(): Promise<PendingPaymentItem[]> {
    const res = await authFetch(`${BACKEND_URL}/admin/payments/pending`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al obtener pagos pendientes');
    }
    return data.data || [];
  },

  async approvePayment(paymentId: string, reviewerId?: string) {
    const res = await authFetch(`${BACKEND_URL}/admin/payments/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId, reviewerId }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al aprobar pago');
    }
    return data;
  },

  async rejectPayment(paymentId: string, reason: string, reviewerId?: string) {
    const res = await authFetch(`${BACKEND_URL}/admin/payments/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId, reason, reviewerId }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al rechazar pago');
    }
    return data;
  },

  /**
   * 9-bis. Mesa de personal: listado, permisos granulares y altas.
   *
   * Permite que la mesa de verificacion KYC la operen MAS personas que el
   * admin: se da de alta personal con el rol `kyc_officer` y se conceden o
   * quitan permisos concretos por persona.
   */
  async getStaffList(): Promise<StaffPermissionRow[]> {
    const res = await authFetch(`${BACKEND_URL}/admin/staff`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al obtener el personal');
    }
    return data.data || [];
  },

  async getPermissionCatalog(): Promise<PermissionCatalog> {
    const res = await authFetch(`${BACKEND_URL}/admin/staff/catalog`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al obtener el catalogo de permisos');
    }
    return data.data || { catalog: {}, roles: {} };
  },

  async setStaffPermission(
    staffId: string,
    permission: string,
    effect: 'grant' | 'revoke',
    note?: string
  ) {
    const res = await authFetch(`${BACKEND_URL}/admin/staff/${staffId}/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permission, effect, note }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al modificar el permiso');
    }
    return data;
  },

  async updateStaffMember(
    staffId: string,
    payload: { role?: string; status?: string }
  ) {
    const res = await authFetch(`${BACKEND_URL}/admin/staff/${staffId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al actualizar el miembro del personal');
    }
    return data;
  },

  async createStaffMember(payload: {
    email: string;
    password: string;
    fullName: string;
    cedulaType?: string;
    cedulaNumber: string;
    phone?: string;
    role: string;
    permissions?: Record<string, boolean>;
  }) {
    const res = await authFetch(`${BACKEND_URL}/admin/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al crear el miembro del personal');
    }
    return data;
  },

  /**
   * 10. Reportar pago bancario para verificación de Mesa de Control
   */
  async reportPayment(params: {
    loanId: string;
    installmentId: string;
    referenceNumber: string;
    bankOrigin?: string;
    amount?: number;
    paymentMethod?: string;
    payerPhone?: string;
    receiptFile?: File | null;
  }) {
    const res = await authFetch(`${BACKEND_URL}/payments/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loanId: params.loanId,
        installmentId: params.installmentId,
        referenceNumber: params.referenceNumber,
        bankOrigin: params.bankOrigin || 'Banesco',
        amount: params.amount,
        paymentMethod: params.paymentMethod || 'pago_movil',
        payerPhone: params.payerPhone,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || data.message || 'Error al reportar pago bancario.');
    }
    return data.data || data;
  },

  /**
   * 10.1 Obtener cuenta bancaria oficial de recaudacion de Ubii
   */
  async getPaymentDestination() {
    const res = await authFetch(`${BACKEND_URL}/payments/destination`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      return null;
    }
    return data.data || null;
  },

  /**
   * 11. Cuentas Bancarias de Desembolso (SUDEBAN compliance)
   */
  async getBankAccounts(profileId: string) {
    const res = await authFetch(`${BACKEND_URL}/bank-accounts/profile/${profileId}`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al obtener cuentas bancarias');
    }
    return data.data || [];
  },

  async registerBankAccount(accountData: {
    profileId: string;
    bankCode: string;
    bankName: string;
    accountNumber?: string;
    accountType: 'pago_movil' | 'corriente' | 'ahorro';
    phone?: string;
    cedulaType: 'V' | 'E' | 'J';
    cedulaNumber: string;
    accountHolderName: string;
    isDefault?: boolean;
  }) {
    const res = await authFetch(`${BACKEND_URL}/bank-accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(accountData),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al registrar cuenta bancaria');
    }
    return data.data;
  },

  async deleteBankAccount(id: string, profileId: string) {
    const res = await authFetch(`${BACKEND_URL}/bank-accounts/${id}?profileId=${profileId}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al eliminar cuenta bancaria');
    }
    return data;
  },

  /**
   * 12. Plan de pagos de un credito (cotizacion).
   *
   * La PWA NO calcula intereses: pide el plan al backend y muestra lo que
   * devuelve. La formula vive en una sola funcion
   * (`public.calculate_ubii_loan_terms`).
   */
  async getLoanQuote(params: { amount: number; termWeeks: number }) {
    const res = await authFetch(`${BACKEND_URL}/loans/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || data.message || 'No se pudo calcular el plan de pagos.');
    }
    return data.data as LoanQuote;
  },

  /**
   * 13. Solicitud Real de Microcrédito con Desembolso Bancario
   */
  async requestLoan(params: {
    profileId: string;
    amount: number;
    termWeeks: number;
    bankAccountId?: string;
  }) {
    const res = await authFetch(`${BACKEND_URL}/loans/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || data.message || 'Error al procesar solicitud de crédito.');
    }
    return data.data;
  },

  /**
   * 14. Reglas de gamificación y niveles editables
   */
  async getGamificationRules(): Promise<GamificationRules> {
    const res = await authFetch(`${BACKEND_URL}/gamification/rules`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || data.message || 'No se pudieron cargar las reglas de gamificación.');
    }
    return data.data as GamificationRules;
  },

  async updateGamificationRules(rules: GamificationRules): Promise<GamificationRules> {
    const res = await authFetch(`${BACKEND_URL}/gamification/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rules),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || data.message || 'Error al guardar reglas de gamificación.');
    }
    return data.data as GamificationRules;
  },
};

export interface GamificationTierRule {
  id: string;
  label: string;
  limit: number;
  required_streak: number;
  min_score: number;
  description?: string;
}

export interface GamificationRules {
  points_per_installment: number;
  max_score: number;
  tiers: GamificationTierRule[];
  tier_interest?: Record<string, number>;
}
