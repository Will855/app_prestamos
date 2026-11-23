import React, { useState, useEffect, useCallback } from 'react';
import { 
  X, 
  ShieldCheck, 
  UserCheck, 
  CheckCircle2, 
  XCircle, 
  RefreshCw, 
  Eye, 
  CreditCard, 
  AlertTriangle,
  ZoomIn,
  Building2,
  DollarSign,
  FileText
} from 'lucide-react';
import { apiService, PendingKycItem, PendingPaymentItem } from '../services/apiService';

interface AdminBackofficeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onActionComplete?: () => void;
  reviewerId?: string;
  reviewerName?: string;
}

export const AdminBackofficeModal: React.FC<AdminBackofficeModalProps> = ({
  isOpen,
  onClose,
  onActionComplete,
  reviewerId,
  reviewerName,
}) => {

  const [activeTab, setActiveTab] = useState<'kyc' | 'payments'>('kyc');

  // KYC state
  const [kycList, setKycList] = useState<PendingKycItem[]>([]);
  const [isKycLoading, setIsKycLoading] = useState<boolean>(true);
  const [selectedPhoto, setSelectedPhoto] = useState<{ url: string; title: string } | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  // Payments state
  const [paymentList, setPaymentList] = useState<PendingPaymentItem[]>([]);
  const [isPaymentsLoading, setIsPaymentsLoading] = useState<boolean>(true);

  // Notification / Feedback banner
  const [feedback, setFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const showFeedback = (message: string, type: 'success' | 'error' = 'success') => {
    setFeedback({ message, type });
    setTimeout(() => setFeedback(null), 4000);
  };

  // Load pending KYC
  const loadKyc = useCallback(async () => {
    setIsKycLoading(true);
    try {
      const data = await apiService.getPendingKyc();
      setKycList(data);
    } catch (e: any) {
      console.warn('Error loading pending KYC:', e);
    } finally {
      setIsKycLoading(false);
    }
  }, []);

  // Load pending payments
  const loadPayments = useCallback(async () => {
    setIsPaymentsLoading(true);
    try {
      const data = await apiService.getPendingPayments();
      setPaymentList(data);
    } catch (e: any) {
      console.warn('Error loading pending payments:', e);
    } finally {
      setIsPaymentsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;    
    loadKyc();
    loadPayments();
  }, [loadKyc, loadPayments]);

  // Handle KYC Approval
  const handleApproveKyc = async (item: PendingKycItem) => {
    setProcessingId(item.profile_id);
    try {
      await apiService.approveKyc(
        item.profile_id,
        'Aprobado y verificado por la mesa de control Ubii conforme a Ley',
        reviewerId
      );
      showFeedback(`✅ Identidad de ${item.full_name} aprobada y línea de $${item.total_limit} activada.`);
      await loadKyc();
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error al aprobar KYC', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  // Handle KYC Rejection
  const handleRejectKyc = async (item: PendingKycItem) => {
    const reason = prompt(
      `Motivo de rechazo para ${item.full_name}:`,
      'Documento de identidad no coincide o foto borrosa'
    );
    if (!reason || !reason.trim()) return;

    setProcessingId(item.profile_id);
    try {
      await apiService.rejectKyc(item.profile_id, reason.trim(), reviewerId);
      showFeedback(`⚠️ KYC de ${item.full_name} rechazado.`);
      await loadKyc();
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error al rechazar KYC', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  // Handle Payment Approval
  const handleApprovePayment = async (item: PendingPaymentItem) => {
    setProcessingId(item.payment_id);
    try {
      await apiService.approvePayment(item.payment_id, reviewerId);
      showFeedback(`✅ Pago de $${item.amount} USD (Ref: ${item.reference_number}) conciliado y aprobado.`);
      await loadPayments();
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error al conciliar pago', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  // Handle Payment Rejection
  const handleRejectPayment = async (item: PendingPaymentItem) => {
    const reason = prompt(
      `Motivo de rechazo para la referencia ${item.reference_number}:`,
      'Referencia no acreditada en cuenta bancaria'
    );
    if (!reason || !reason.trim()) return;

    setProcessingId(item.payment_id);
    try {
      await apiService.rejectPayment(item.payment_id, reason.trim(), reviewerId);
      showFeedback(`⚠️ Pago rechazado y notificado.`);
      await loadPayments();
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error al rechazar pago', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-2xl bg-ubii-card border border-ubii-border rounded-3xl p-5 sm:p-6 text-white shadow-2xl relative max-h-[92vh] flex flex-col animate-slide-up">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-ubii-purple to-ubii-cyan p-0.5">
              <div className="w-full h-full bg-ubii-card rounded-2xl flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-ubii-cyan" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-white">Mesa de Control y Back-Office</h2>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-extrabold text-[9px] uppercase border border-amber-500/30">
                  Operador: {reviewerName || 'Oficial de Cumplimiento'}
                </span>
              </div>
              <span className="text-xs text-slate-400">Auditoría, Verificación KYC y Conciliación Bancaria</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => { loadKyc(); loadPayments(); }}
              className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition"
              title="Actualizar datos"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Feedback message */}
        {feedback && (
          <div
            className={`my-3 p-3 rounded-2xl text-xs font-bold shadow-lg animate-fade-in ${
              feedback.type === 'success'
                ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/20 border border-rose-500/40 text-rose-300'
            }`}
          >
            {feedback.message}
          </div>
        )}

        {/* Tab switchers with badges */}
        <div className="flex gap-2 py-3 shrink-0 text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('kyc')}
            className={`flex-1 py-2.5 rounded-2xl flex items-center justify-center gap-2 transition ${
              activeTab === 'kyc'
                ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
                : 'bg-ubii-cardElevated text-slate-400 hover:text-white'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            <span>Verificación KYC</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              activeTab === 'kyc' ? 'bg-black text-white' : 'bg-slate-700 text-slate-300'
            }`}>
              {kycList.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('payments')}
            className={`flex-1 py-2.5 rounded-2xl flex items-center justify-center gap-2 transition ${
              activeTab === 'payments'
                ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
                : 'bg-ubii-cardElevated text-slate-400 hover:text-white'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Conciliar Pagos</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              activeTab === 'payments' ? 'bg-black text-white' : 'bg-slate-700 text-slate-300'
            }`}>
              {paymentList.length}
            </span>
          </button>
        </div>

        {/* TAB 1: KYC VERIFICATION DESK */}
        {activeTab === 'kyc' && (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1 no-scrollbar py-2">
            {isKycLoading ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto text-ubii-cyan" />
                <p>Cargando solicitudes de verificación...</p>
              </div>
            ) : kycList.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                <p className="font-bold text-white text-sm">Bandeja KYC Limpia</p>
                <p className="text-slate-500">No hay verificaciones de identidad pendientes de revisión.</p>
              </div>
            ) : (
              kycList.map((item) => (
                <div
                  key={item.profile_id}
                  className="p-4 rounded-3xl bg-ubii-cardElevated border border-white/5 hover:border-ubii-cyan/30 transition space-y-4"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-white text-sm">{item.full_name}</h3>
                        <span className="px-2 py-0.5 rounded-full bg-ubii-purple/20 text-ubii-purpleLight text-[10px] font-bold border border-ubii-purple/30">
                          {item.tier ? item.tier.toUpperCase() : 'SEMILLA'}
                        </span>
                      </div>
                      <span className="text-xs text-slate-400 block mt-0.5">
                        {item.cedula_type}-{item.cedula_number} • {item.phone}
                      </span>
                      {item.email && (
                        <span className="text-[11px] text-slate-500 block">{item.email}</span>
                      )}
                    </div>

                    <div className="text-right">
                      <span className="text-xs text-slate-400 block">Ingreso Declarado:</span>
                      <span className="font-extrabold text-emerald-400 text-sm">
                        ${Number(item.monthly_income).toFixed(2)} USD
                      </span>
                    </div>
                  </div>

                  {/* Photo comparison: Document vs Selfie */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">
                        Cédula de Identidad
                      </span>
                      <div
                        onClick={() => setSelectedPhoto({ url: item.document_photo_url, title: `Cédula: ${item.full_name}` })}
                        className="relative rounded-2xl overflow-hidden aspect-[4/3] bg-black/60 border border-white/10 group cursor-pointer"
                      >
                        <img
                          src={item.document_photo_url}
                          alt="Cédula"
                          className="w-full h-full object-cover group-hover:scale-105 transition"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                          <ZoomIn className="w-6 h-6 text-white" />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">
                        Selfie Biométrico
                      </span>
                      <div
                        onClick={() => setSelectedPhoto({ url: item.selfie_photo_url, title: `Selfie: ${item.full_name}` })}
                        className="relative rounded-2xl overflow-hidden aspect-[4/3] bg-black/60 border border-white/10 group cursor-pointer"
                      >
                        <img
                          src={item.selfie_photo_url}
                          alt="Selfie"
                          className="w-full h-full object-cover group-hover:scale-105 transition"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                          <ZoomIn className="w-6 h-6 text-white" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex gap-2 pt-1 border-t border-white/5">
                    <button
                      type="button"
                      onClick={() => handleRejectKyc(item)}
                      disabled={processingId === item.profile_id}
                      className="flex-1 py-2.5 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Rechazar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleApproveKyc(item)}
                      disabled={processingId === item.profile_id}
                      className="flex-1 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:opacity-95 text-black font-extrabold text-xs flex items-center justify-center gap-1.5 transition shadow-lg shadow-emerald-900/20 disabled:opacity-50"
                    >
                      {processingId === item.profile_id ? (
                        <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 fill-black text-emerald-500" />
                          <span>Aprobar y Activar Línea</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: RECONCILIATION PAYMENTS DESK */}
        {activeTab === 'payments' && (
          <div className="flex-1 overflow-y-auto space-y-3 pr-1 no-scrollbar py-2">
            {isPaymentsLoading ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto text-ubii-cyan" />
                <p>Cargando pagos pendientes...</p>
              </div>
            ) : paymentList.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                <p className="font-bold text-white text-sm">Conciliación al Día</p>
                <p className="text-slate-500">No hay pagos pendientes por conciliar en este momento.</p>
              </div>
            ) : (
              paymentList.map((pay) => (
                <div
                  key={pay.payment_id}
                  className="p-4 rounded-3xl bg-ubii-cardElevated border border-white/5 hover:border-ubii-cyan/30 transition space-y-3"
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-white text-sm">{pay.user_full_name}</span>
                        <span className="text-xs text-slate-400">({pay.cedula_type}-{pay.cedula_number})</span>
                      </div>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Préstamo: <strong className="text-ubii-cyan">{pay.loan_number}</strong> • Cuota #{pay.installment_number} de {pay.total_installments}
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="text-xs text-slate-400 block">Monto a Conciliar:</span>
                      <span className="font-black text-emerald-400 text-base">
                        ${Number(pay.amount).toFixed(2)} USD
                      </span>
                    </div>
                  </div>

                  {/* Bank Reference Details */}
                  <div className="p-3 rounded-2xl bg-black/40 border border-white/5 text-xs grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase">Banco de Origen:</span>
                      <span className="font-bold text-white">{pay.bank_origin || 'Banesco'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase">Referencia Bancaria:</span>
                      <span className="font-mono font-bold text-ubii-cyan">{pay.reference_number}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase">Método:</span>
                      <span className="text-slate-300 font-semibold uppercase">{pay.payment_method}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase">Fecha de Registro:</span>
                      <span className="text-slate-300">{new Date(pay.created_at).toLocaleDateString()}</span>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex gap-2 pt-1 border-t border-white/5">
                    <button
                      type="button"
                      onClick={() => handleRejectPayment(pay)}
                      disabled={processingId === pay.payment_id}
                      className="flex-1 py-2.5 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Rechazar Pago</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleApprovePayment(pay)}
                      disabled={processingId === pay.payment_id}
                      className="flex-1 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:opacity-95 text-black font-extrabold text-xs flex items-center justify-center gap-1.5 transition shadow-lg shadow-emerald-900/20 disabled:opacity-50"
                    >
                      {processingId === pay.payment_id ? (
                        <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 fill-black text-emerald-500" />
                          <span>Conciliar en 1 Toque</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Modal: Zoom in Photo */}
        {selectedPhoto && (
          <div
            onClick={() => setSelectedPhoto(null)}
            className="fixed inset-0 z-60 bg-black/90 flex flex-col items-center justify-center p-4 animate-fade-in"
          >
            <div className="max-w-lg w-full bg-ubii-card border border-white/10 rounded-3xl p-4 text-white relative">
              <div className="flex items-center justify-between mb-3">
                <span className="font-bold text-sm">{selectedPhoto.title}</span>
                <button
                  onClick={() => setSelectedPhoto(null)}
                  className="p-1 rounded-lg bg-slate-800 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <img
                src={selectedPhoto.url}
                alt="Zoom"
                className="w-full h-auto max-h-[70vh] object-contain rounded-2xl"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
