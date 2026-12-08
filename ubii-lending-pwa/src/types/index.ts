/**
 * Ubii Lending System - Core Architecture Types & DTOs (Frontend / PWA)
 * Complete TypeScript definitions guaranteeing full alignment with Backend and Database
 */

// ============================================================================
// 1. BASE DOMAIN ENUMS & UNION TYPES
// ============================================================================

export type CreditTier = 'bronce' | 'plata' | 'oro' | 'platino';

export type KycStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected';

export type LoanStatus = 'active' | 'in_review' | 'paid' | 'overdue' | 'rejected';

export type InstallmentStatus = 'paid' | 'pending' | 'due_soon' | 'overdue' | 'pending_review';

export type PaymentStatus = 'pending_verification' | 'approved' | 'rejected';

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
// 2. CORE DATABASE / CLIENT ENTITIES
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
  walletBalance?: number;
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
  number: number;
  totalInstallments: number;
  dueDate: string;
  amount: number;
  status: InstallmentStatus;
  // Extended fields for backend alignment
  loanId?: string;
  installmentNumber?: number;
  amountPaid?: number;
  paidAt?: string | Date;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface BankAccount {
  id: string;
  profileId: string;
  bankCode: string;
  bankName: string;
  accountNumber?: string | null;
  accountType: 'pago_movil' | 'corriente' | 'ahorro';
  phone?: string | null;
  cedulaType: 'V' | 'E' | 'J';
  cedulaNumber: string;
  accountHolderName: string;
  isDefault: boolean;
  isVerified: boolean;
  createdAt?: string | Date;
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
  type: TransactionType | 'disbursement' | 'repayment' | 'level_up';
  title: string;
  description: string;
  date: string;
  amount: number;
  positive: boolean;
  referenceId?: string;
  metadata?: Record<string, any>;
  createdAt?: string | Date;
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
// 3. UI STATE & PWA SPECIFIC MODELS
// ============================================================================

export interface UserCreditProfile {
  id?: string;
  authUserId?: string;
  email?: string;
  name: string;
  ci: string;
  phone: string;
  kycStatus?: 'pending_review' | 'approved' | 'rejected';
  tier: CreditTier;
  tierName: string;
  availableLimit: number;
  walletBalance?: number;
  totalLimit: number;
  nextTierLimit: number;
  score: number; // 0 - 1000
  streak: number; // Pagos consecutivos
  paymentsToNextTier: number;
  activeLoanAmount: number;
}

export interface ActiveLoan {
  id: string;
  loanNumber: string;
  amount: number;
  totalDue: number;
  remainingAmount: number;
  termWeeks: number;
  startDate: string;
  status: 'active' | 'in_review' | 'paid' | 'overdue';
  installments: Installment[];
}

export interface Mission {
  id: string;
  title: string;
  description: string;
  points: number;
  completed: boolean;
  tag: string;
}

// ============================================================================
// 4. REQUEST & RESPONSE DTOs
// ============================================================================

export interface ApproveKycDto {
  profileId: string;
  notes?: string;
}

export interface RejectKycDto {
  profileId: string;
  reason?: string;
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
  monthly_income?: number | string;
  birth_date?: string;
  kyc_status: string;
  document_photo_url?: string;
  selfie_photo_url?: string;
  submitted_at: string;
  total_limit?: number | string;
  tier?: string;
}

export interface ApprovePaymentDto {
  paymentId?: string;
  loanId?: string;
  installmentId?: string;
  referenceNumber?: string;
  bankOrigin?: string;
}

export interface RejectPaymentDto {
  paymentId?: string;
  reason?: string;
  notes?: string;
}

export interface PendingPaymentItem {
  payment_id: string;
  loan_id: string;
  profile_id: string;
  amount: number | string;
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
  loan_remaining_amount: number | string;
  installment_id?: string;
  installment_number?: number;
  total_installments?: number;
  installment_due_date?: string;
}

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
  recipientProfileId: string;
  amountUSD: number;
  note?: string;
}

export interface P2PTransferResult {
  transferRef: string;
  amountUSD: number;
  amountVES: number;
  bcvRate: number;
  sender: { id: string; name: string };
  recipient: { id: string; name: string };
  transferredAt: string;
}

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
// 5. UNIFORM API RESPONSE WRAPPER
// ============================================================================

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  count?: number;
  [key: string]: any;
}
