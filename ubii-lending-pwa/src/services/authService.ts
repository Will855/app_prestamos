import { supabase } from './supabaseClient';
import { apiService } from './apiService';
import { UserCreditProfile, ActiveLoan, Transaction } from '../types';

export interface RegisterPayload {
  cedulaType: 'V' | 'E';
  cedulaNumber: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  password: string;
  occupation: string;
  monthlyIncome: number;
  birthDate?: string;
  deviceFingerprint?: string;
  ipAddress?: string;
}

export interface UserDashboardData {
  profile: UserCreditProfile & { id: string; authUserId?: string; email: string };
  activeLoan: ActiveLoan | null;
  transactions: Transaction[];
}

export const authService = {
  /**
   * Check if user is currently authenticated with Supabase
   */
  async getCurrentSession() {
    try {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error || !session) return null;
      return session.user;
    } catch (e) {
      console.warn('Error checking session:', e);
      return null;
    }
  },

  /**
   * Send 6-digit OTP to user's phone or email
   */
  async sendOtp(identifier: string): Promise<{ success: boolean; code?: string; expiresInSeconds: number; message?: string }> {
    const cleanId = identifier.trim().replace(/[\s-]/g, '');
    
    // Strict Venezuelan mobile carrier validation: 0412, 0414, 0424, 0416, 0426 (11 digits)
    const vzlaPhoneRegex = /^(0412|0414|0424|0416|0426)\d{7}$/;
    if (!cleanId.includes('@') && !vzlaPhoneRegex.test(cleanId)) {
      throw new Error('Número telefónico inválido. Debe ser una línea móvil venezolana válida (0412, 0414, 0424, 0416 o 0426).');
    }

    const { data, error } = await supabase.rpc('send_ubii_otp', {
      p_identifier: cleanId,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (data && data.success === false) {
      throw new Error(data.message || data.error || 'No se pudo despachar el código OTP.');
    }

    return data;
  },

  /**
   * Verify 6-digit OTP code with anti-bruteforce protection
   */
  async verifyOtp(identifier: string, code: string): Promise<{ success: boolean; verified: boolean; message?: string }> {
    const cleanId = identifier.trim().replace(/[\s-]/g, '');
    const cleanCode = code.trim();

    if (cleanCode.length !== 6 || !/^\d{6}$/.test(cleanCode)) {
      throw new Error('El código OTP debe ser de 6 dígitos numéricos.');
    }

    const { data, error } = await supabase.rpc('verify_ubii_otp', {
      p_identifier: cleanId,
      p_code: cleanCode,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (data && (data.success === false || data.verified === false)) {
      throw new Error(data.error || data.message || 'Código de seguridad incorrecto.');
    }

    return data;
  },

  /**
   * Sube una imagen dataURL al bucket privado kyc-documents evitando almacenar blobs base64 en Postgres.
   */
  async uploadKycImageToBucket(authUserId: string, kind: 'cedula' | 'selfie', dataUrl: string): Promise<string> {
    if (!dataUrl.startsWith('data:image/')) return dataUrl;
    const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
    if (!match) return dataUrl;

    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const ext = mimeType.split('/')[1] === 'jpeg' ? 'jpg' : mimeType.split('/')[1];
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });
    const objectPath = `${authUserId}/${kind}_${Date.now()}.${ext}`;

    const { error } = await supabase.storage
      .from('kyc-documents')
      .upload(objectPath, blob, { contentType: mimeType, upsert: false });

    if (error) {
      throw new Error(`Error subiendo imagen ${kind} al bucket seguro: ${error.message}`);
    }
    return `storage://kyc-documents/${objectPath}`;
  },

  /**
   * Submit KYC photos (Cédula + Selfie) to manual review queue with IP & device fingerprint
   */
  async submitKyc(
    profileId: string,
    documentPhoto: string,
    selfiePhoto: string,
    ipAddress?: string,
    deviceFingerprint?: string
  ) {
    let finalDocUrl = documentPhoto;
    let finalSelfieUrl = selfiePhoto;

    const sessionUser = await this.getCurrentSession();
    if (sessionUser?.id) {
      try {
        [finalDocUrl, finalSelfieUrl] = await Promise.all([
          this.uploadKycImageToBucket(sessionUser.id, 'cedula', documentPhoto),
          this.uploadKycImageToBucket(sessionUser.id, 'selfie', selfiePhoto),
        ]);
      } catch (storageErr) {
        // Fallback seguro solo si el endpoint de storage no esta disponible en local
        console.warn('[KYC] Storage no disponible, usando validacion RPC acotada:', storageErr);
      }
    }

    const { data, error } = await supabase.rpc('submit_ubii_kyc', {
      p_profile_id: profileId,
      p_document_photo: finalDocUrl,
      p_selfie_photo: finalSelfieUrl,
      p_ip_address: ipAddress || null,
      p_device_fingerprint: deviceFingerprint || null,
    });

    if (error) {
      throw new Error(error.message);
    }

    return data;
  },

  /**
   * NOTA: la aprobacion/rechazo de KYC NO se expone en el cliente.
   *
   * `approve_ubii_kyc` / `reject_ubii_kyc` son SECURITY DEFINER (owner
   * postgres, BYPASSRLS). Invocarlas desde el navegador permitia que el
   * prestatario se auto-aprobara su propia identidad. Esa operacion vive
   * ahora exclusivamente en el backend (GET/POST /api/admin/kyc/*),
   * protegida por requireStaff.
   */

  /**
   * Register a new user in Supabase Auth & create their Ubii profile with Tier 1 credit line
   */
  async register(payload: RegisterPayload): Promise<{ profile: any; creditLine: any }> {
    const cleanEmail = payload.email.trim().toLowerCase();
    const cleanCedulaNum = payload.cedulaNumber.replace(/\D/g, '');
    const cleanPhone = payload.phone.replace(/[\s-]/g, '');

    // 1. Sign up with Supabase GoTrue Auth
    const { data: authData, error: authError } = await supabase.auth.signUp({
      email: cleanEmail,
      password: payload.password,
      options: {
        data: {
          full_name: `${payload.firstName} ${payload.lastName}`.trim(),
          phone: cleanPhone,
          cedula: `${payload.cedulaType}-${cleanCedulaNum}`,
        },
      },
    });

    if (authError) {
      if (authError.message.includes('already registered')) {
        throw new Error('El correo electrónico ya se encuentra registrado.');
      }
      throw new Error(authError.message);
    }

    const authUserId = authData.user?.id;
    if (!authUserId) {
      throw new Error('No se pudo generar la cuenta de autenticación.');
    }

    // 2. Call PostgreSQL RPC to create Profile & Credit Line atomically
    const { data: rpcData, error: rpcError } = await supabase.rpc('register_ubii_user', {
      p_auth_user_id: authUserId,
      p_cedula_type: payload.cedulaType,
      p_cedula_number: cleanCedulaNum,
      p_first_name: payload.firstName.trim(),
      p_last_name: payload.lastName.trim(),
      p_phone: cleanPhone,
      p_email: cleanEmail,
      p_occupation: payload.occupation || 'Independiente',
      p_monthly_income: payload.monthlyIncome || 250.0,
      p_birth_date: payload.birthDate || null,
      p_device_fingerprint: payload.deviceFingerprint || null,
      p_ip_address: payload.ipAddress || null,
    });

    if (rpcError) {
      throw new Error(rpcError.message);
    }

    return rpcData;
  },

  /**
   * Log in using Cédula, Phone or Email + Password
   */
  async login(identifier: string, password: string) {
    const cleanId = identifier.trim();
    let emailToUse = cleanId;

    // If identifier doesn't look like an email, lookup email by cedula or phone via RPC
    if (!cleanId.includes('@')) {
      const { data: lookupData, error: lookupError } = await supabase.rpc('lookup_ubii_login_email', {
        p_identifier: cleanId,
      });

      if (lookupError || !lookupData || lookupData.length === 0) {
        throw new Error(`No se encontró cuenta asociada a la cédula o teléfono "${cleanId}".`);
      }

      emailToUse = lookupData[0].email;
    }

    // Authenticate with GoTrue
    const { data, error } = await supabase.auth.signInWithPassword({
      email: emailToUse,
      password,
    });

    if (error) {
      if (error.message.includes('Invalid login credentials')) {
        throw new Error('Contraseña incorrecta o usuario no encontrado.');
      }
      throw new Error(error.message);
    }

    return data;
  },

  /**
   * Sign out from Supabase
   */
  async logout() {
    await supabase.auth.signOut();
  },

  /**
   * Fetch complete user dashboard data from Supabase
   *
   * `get_ubii_user_data` es SECURITY DEFINER y acepta un identificador de
   * usuario arbitrario: consultarla con el id de otro abria su dashboard
   * completo. Por eso se valida que el id solicitado sea el de la sesion
   * activa; si no coincide, se rechaza la llamada.
   */
  async getDashboardData(authUserId: string): Promise<UserDashboardData | null> {
    const sessionUser = await this.getCurrentSession();

    if (!sessionUser) {
      console.warn('getDashboardData: no hay sesion activa.');
      return null;
    }

    if (sessionUser.id !== authUserId) {
      console.error('getDashboardData: se intento consultar el dashboard de otra cuenta.');
      return null;
    }

    const { data, error } = await supabase.rpc('get_ubii_user_data', {
      p_auth_user_id: authUserId,
    });

    if (error || !data) {
      console.error('Error fetching user dashboard:', error);
      return null;
    }

    return data as UserDashboardData;
  },

  /**
   * Request a new micro-loan against available credit
   */
  async requestLoan(profileId: string, amount: number, termWeeks: number = 4) {
    const { data, error } = await supabase.rpc('request_ubii_loan', {
      p_profile_id: profileId,
      p_amount: amount,
      p_term_weeks: termWeeks,
      p_disbursement_method: 'pago_movil',
      p_disbursement_bank: '0102',
    });

    if (error) {
      throw new Error(error.message);
    }

    return data;
  },

  /**
   * Pay an installment and trigger gamified progression
   */
  async payInstallment(
    loanId: string,
    installmentId: string,
    method: string,
    reference: string,
    bank: string
  ) {
    const { data, error } = await supabase.rpc('pay_ubii_installment', {
      p_loan_id: loanId,
      p_installment_id: installmentId,
      p_payment_method: method,
      p_reference_number: reference,
      p_bank_origin: bank,
    });

    if (error) {
      throw new Error(error.message);
    }

    return data;
  },

  /**
   * Report an installment payment for back-office bank reconciliation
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
    // 1. Try Backend API first
    try {
      return await apiService.reportPayment(params);
    } catch (apiErr: any) {
      console.warn('Backend API /payments/report unavailable, falling back to Supabase RPC:', apiErr);

      // 2. Fallback to Supabase report_ubii_payment RPC
      const { data, error } = await supabase.rpc('report_ubii_payment', {
        p_loan_id: params.loanId,
        p_installment_id: params.installmentId,
        p_reference_number: params.referenceNumber,
        p_bank_origin: params.bankOrigin || 'Banesco',
        p_amount: params.amount,
        p_payment_method: params.paymentMethod || 'pago_movil',
      });

      if (error) {
        throw new Error(error.message);
      }

      return data;
    }
  },
};
