/**
 * Ubii Lending System - Core Architecture Types & DTOs
 * Exhaustive TypeScript definitions for Backend Entities, DTOs and API Responses
 */

// ============================================================================
// 1. BASE DOMAIN ENUMS & UNION TYPES
// ============================================================================

export type CreditTier = 'bronce' | 'plata' | 'oro' | 'platino';

export type KycStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected';

export type LoanStatus = 'active' | 'in_review' | 'paid' | 'overdue' | 'rejected';

export type InstallmentStatus = 'paid' | 'pending' | 'due_soon' | 'pending_review' | 'overdue';

export type PaymentStatus = 'pending_review' | 'pending_verification' | 'approved' | 'rejected';

export type PaymentMethod =
  | 'pago_movil'
  | 'binance_usdt'
  | 'usd_cash'
  | 'zelle'
  | 'transferencia_bs'
  | 'ubii_balance'
  | string;

export type TransactionType =
  | 'disbursement'
  | 'repayment'
  | 'level_up'
  | 'bonus'
  | 'transfer_sent'
  | 'transfer_received'
  | 'payment_request_paid'
  | 'payment_request_received'
  | 'binance_deposit'
  | 'binance_repayment'
  | 'fee';

export type NotificationCategory = 'payments' | 'loans' | 'security' | 'general';

// ============================================================================
// 2. CORE DATABASE ENTITIES
// ============================================================================

export interface UserProfile {
  id: string;
  authUserId?: string;
  cedulaType: 'V' | 'E' | 'J' | 'G' | string;
  cedulaNumber: string;
  firstName: string;
  lastName: string;
  fullName: string;
  phone: string;
  email: string;
  occupation?: string;
  monthlyIncome?: number;
  birthDate?: string;
  kycStatus: KycStatus;
  documentPhotoUrl?: string;
  selfiePhotoUrl?: string;
  deviceFingerprint?: string;
  ipAddress?: string;
  createdAt: string | Date;
  updatedAt?: string | Date;
}

export interface CreditLine {
  id: string;
  profileId: string;
  tier: CreditTier;
  totalLimit: number;
  availableLimit: number;
  activeLoanAmount: number;
  creditScore: number;
  paymentStreak: number;
  paymentsToNextTier: number;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface Loan {
  id: string;
  profileId: string;
  loanNumber: string;
  frappeLoanId?: string;
  amount: number;
  totalAmount: number;
  remainingAmount: number;
  termWeeks: number;
  status: LoanStatus;
  disbursementBank?: string;
  disbursementPhone?: string;
  disbursementCedula?: string;
  createdAt: string | Date;
  updatedAt?: string | Date;
  installments?: Installment[];
}

export interface Installment {
  id: string;
  loanId: string;
  installmentNumber: number;
  totalInstallments: number;
  dueDate: string;
  amount: number;
  amountPaid?: number;
  status: InstallmentStatus;
  paidAt?: string | Date;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface Payment {
  id: string;
  loanId: string;
  profileId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  bankOrigin?: string;
  referenceNumber: string;
  paymentDate: string | Date;
  status: PaymentStatus;
  notes?: string;
  createdAt: string | Date;
  updatedAt?: string | Date;
}

export interface Transaction {
  id: string;
  profileId: string;
  type: TransactionType;
  title: string;
  description: string;
  amount: number;
  positive: boolean;
  referenceId?: string;
  metadata?: Record<string, any>;
  createdAt: string | Date;
}

export interface Notification {
  id: string;
  profileId: string;
  type: string;
  category: NotificationCategory;
  title: string;
  body: string;
  actionUrl?: string;
  metadata?: Record<string, any>;
  isRead: boolean;
  createdAt: string | Date;
}

export interface AuditLog {
  id: string;
  action: string;
  category: string;
  performedBy?: string;
  targetProfileId?: string;
  entityType: string;
  entityId?: string;
  oldValues?: Record<string, any>;
  newValues?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Record<string, any>;
  createdAt: string | Date;
}

// ============================================================================
// 3. REQUEST & RESPONSE DTOs
// ============================================================================

// KYC DTOs
export interface ApproveKycDto {
  profileId: string;
  notes?: string;
  reviewerId?: string;
  riskScore?: number;
}

export interface RejectKycDto {
  profileId: string;
  reason?: string;
  reviewerId?: string;
}

export interface PendingKycItem {
  verification_id?: string;
  profile_id: string;
  cedula_type: string;
  cedula_number: string;
  first_name: string;
  last_name: string;
  full_name: string;
  phone: string;
  email: string;
  occupation?: string;
  monthly_income?: number;
  birth_date?: string;
  kyc_status: string;
  document_photo_url?: string;
  selfie_photo_url?: string;
  submitted_at: string;
  total_limit?: number;
  tier?: string;
}

// Payment DTOs
export interface ReportPaymentDto {
  loanId: string;
  installmentId: string;
  referenceNumber: string;
  bankOrigin?: string;
  amount?: number;
  paymentMethod?: string;
  profileId?: string;
}

export interface CreateLoanDto {
  profileId: string;
  amount: number;
  termWeeks?: number;
  bankAccountId?: string;
  disbursementMethod?: string;
  disbursementBank?: string;
  disbursementPhone?: string;
}

export interface ApprovePaymentDto {
  paymentId?: string;
  loanId?: string;
  frappeLoanId?: string;
  installmentId?: string;
  referenceNumber?: string;
  bankOrigin?: string;
  reviewerId?: string;
}

export interface RejectPaymentDto {
  paymentId?: string;
  reason?: string;
  notes?: string;
  reviewerId?: string;
}

export interface PendingPaymentItem {
  payment_id: string;
  loan_id: string;
  profile_id: string;
  amount: number;
  payment_method: string;
  bank_origin?: string;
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
  loan_remaining_amount: number;
  installment_id?: string;
  installment_number?: number;
  total_installments?: number;
  installment_due_date?: string;
}

// P2P DTOs
export interface P2PLookupDto {
  identifier: string;
}

export interface RecipientProfile {
  id: string;
  fullName: string;
  cedula: string;
  phone: string;
  email: string;
  isVerified: boolean;
}

export interface P2PTransferDto {
  senderProfileId: string;
  recipientProfileId?: string;
  recipientIdentifier?: string;
  amountUSD: number;
  note?: string;
  idempotencyKey?: string;
}

export interface P2PTransferResult {
  transferRef: string;
  transferNumber?: string;
  amountUSD: number;
  amountVES: number;
  bcvRate: number;
  feeUSD?: number;
  sender?: { id: string; name: string };
  recipient: { id: string; name: string; ci?: string; phone?: string };
  transferredAt: string;
  newAvailableLimit?: number;
  idempotent?: boolean;
}

// Binance Pay DTOs
export interface CreateBinanceOrderDto {
  amount: number;
  currency?: string;
  orderId?: string;
  description?: string;
  profileId?: string;
  loanId?: string;
  installmentId?: string;
}

export interface BinanceWebhookPayload {
  bizType: string;
  bizId: string;
  bizStatus: 'PAY_SUCCESS' | 'PAY_CLOSED';
  data: string;
}

export interface BinancePayoutDto {
  profileId: string;
  recipientType: 'UID' | 'PAY_ID' | 'EMAIL';
  recipientValue: string;
  amount: number;
  note?: string;
}

export interface BinanceOrderResult {
  prepayId: string;
  merchantTradeNo: string;
  amount: number;
  currency: string;
  checkoutUrl: string;
  deeplink: string;
  qrContent: string;
  expireTime: number;
}

// BCV & IGTF DTOs
export interface BcvRateResponse {
  rate: number;
  currency: string;
  source: string;
  lastUpdated: string;
  fromCache?: boolean;
}

export interface IgtfCalculationResponse {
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

// Notification & Email DTOs
export interface NotificationDto {
  profileId: string;
  title: string;
  message: string;
  category?: NotificationCategory;
  type?: string;
  actionUrl?: string;
  metadata?: Record<string, any>;
}

export interface SendEmailDto {
  template?: string;
  to: string;
  name?: string;
  [key: string]: any;
}

// ============================================================================
// 4. UNIFORM API RESPONSE WRAPPER
// ============================================================================

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  count?: number;
  [key: string]: any;
}
