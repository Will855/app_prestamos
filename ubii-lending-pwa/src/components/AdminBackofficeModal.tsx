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
  FileText,
  Trophy,
  Save,
  TrendingUp,
  Award,
  Minus,
  Plus
} from 'lucide-react';
import {
  apiService,
  PendingKycItem,
  PendingPaymentItem,
  GamificationRules,
  StaffPermissionRow,
  PermissionCatalog,
} from '../services/apiService';
import {
  StaffPermission,
  STAFF_PERMISSION_LABELS,
  STAFF_ROLE_LABELS,
} from '../services/permissions';

interface AdminBackofficeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onActionComplete?: () => void;
  reviewerId?: string;
  reviewerName?: string;
  /** Permisos efectivos del operador: definen que se puede ver y hacer. */
  permissions?: string[];
}

const NumberStepper: React.FC<{
  value: number;
  min?: number;
  max?: number;
  step?: number;
  prefix?: string;
  onChange: (val: number) => void;
}> = ({ value, min = 0, max, step = 1, prefix, onChange }) => {
  const clamp = (n: number) => {
    const low = Math.max(min, n);
    return max !== undefined ? Math.min(max, low) : low;
  };
  return (
    <div className="flex items-center rounded-xl bg-slate-950/85 border border-white/10 focus-within:border-ubii-cyan transition overflow-hidden">
      <button
        type="button"
        onClick={() => onChange(clamp(value - step))}
        className="px-2 py-2 text-slate-400 hover:text-white hover:bg-white/5 active:bg-white/10 transition shrink-0"
        aria-label="Disminuir"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <div className="flex-1 flex items-center justify-center min-w-0">
        {prefix && <span className="text-[11px] font-bold text-slate-400 mr-0.5">{prefix}</span>}
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(clamp(Number(e.target.value || 0)))}
          className="w-full py-1.5 bg-transparent text-center text-xs font-bold text-white outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
      </div>
      <button
        type="button"
        onClick={() => onChange(clamp(value + step))}
        className="px-2 py-2 text-slate-400 hover:text-ubii-cyan hover:bg-white/5 active:bg-white/10 transition shrink-0"
        aria-label="Aumentar"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const AdminBackofficeModal: React.FC<AdminBackofficeModalProps> = ({
  isOpen,
  onClose,
  onActionComplete,
  reviewerId,
  reviewerName,
  permissions,
}) => {

  const [activeTab, setActiveTab] = useState<'kyc' | 'payments' | 'gamification' | 'team'>('kyc');

  // Gamification state
  const [gamificationRules, setGamificationRules] = useState<GamificationRules | null>(null);
  const [isRulesLoading, setIsRulesLoading] = useState<boolean>(false);
  const [isSavingRules, setIsSavingRules] = useState<boolean>(false);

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

  // ------------------------------------------------------------------------
  // Permisos del operador.
  //
  // La mesa de control se abre por PERMISOS, no por rol: un oficial de KYC
  // ve la bandeja de identidad y nada mas; un admin puede quitarle el
  // boton de aprobar a una persona concreta sin cambiarle el rol.
  // ------------------------------------------------------------------------
  const perms = permissions ?? [];
  const canReadKyc = perms.includes(StaffPermission.KYC_PENDING_READ);
  const canApproveKyc = perms.includes(StaffPermission.KYC_APPROVE);
  const canRejectKyc = perms.includes(StaffPermission.KYC_REJECT);
  const canReadPayments = perms.includes(StaffPermission.PAYMENTS_PENDING_READ);
  const canApprovePayments = perms.includes(StaffPermission.PAYMENTS_APPROVE);
  const canRejectPayments = perms.includes(StaffPermission.PAYMENTS_REJECT);
  const canManageStaff = perms.includes(StaffPermission.STAFF_MANAGE);
  const canManageGamification = perms.includes(StaffPermission.GAMIFICATION_MANAGE);

  // Estado de la mesa de personal
  const [staffList, setStaffList] = useState<StaffPermissionRow[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalog>({ catalog: {}, roles: {} });
  const [isStaffLoading, setIsStaffLoading] = useState<boolean>(false);
  const [staffFormOpen, setStaffFormOpen] = useState<boolean>(false);
  const [newMember, setNewMember] = useState({
    email: '',
    password: '',
    fullName: '',
    cedulaType: 'V',
    cedulaNumber: '',
    phone: '',
    role: 'kyc_officer',
    permissions: {} as Record<string, boolean>,
  });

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

  const loadGamificationRules = useCallback(async () => {
    setIsRulesLoading(true);
    try {
      const rules = await apiService.getGamificationRules();
      setGamificationRules(rules);
    } catch (e: any) {
      console.warn('Error loading gamification rules:', e);
    } finally {
      setIsRulesLoading(false);
    }
  }, []);

  // Carga de la mesa de personal (permiso staff.manage).
  const loadStaff = useCallback(async () => {
    setIsStaffLoading(true);
    try {
      const [rows, cat] = await Promise.all([
        apiService.getStaffList(),
        apiService.getPermissionCatalog(),
      ]);
      setStaffList(rows);
      setCatalog(cat);
    } catch (e: any) {
      console.warn('Error loading staff permissions:', e);
    } finally {
      setIsStaffLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    // Solo se pide lo que el operador puede ver: pedir de mas solo produce
    // errores 403 que el usuario no puede arreglar.
    if (canReadKyc) loadKyc();
    if (canReadPayments) loadPayments();
    if (canManageStaff) loadStaff();
    if (canManageGamification) loadGamificationRules();

    // La primera pestana disponible es la que se abre.
    if (!canReadKyc) {
      setActiveTab(
        canReadPayments
          ? 'payments'
          : canManageStaff
          ? 'team'
          : canManageGamification
          ? 'gamification'
          : 'kyc'
      );
    }
  }, [
    isOpen,
    loadKyc,
    loadPayments,
    loadStaff,
    loadGamificationRules,
    canReadKyc,
    canReadPayments,
    canManageStaff,
    canManageGamification,
  ]);

  const handleSaveRules = async () => {
    if (!gamificationRules) return;
    setIsSavingRules(true);
    try {
      const updated = await apiService.updateGamificationRules(gamificationRules);
      setGamificationRules(updated);
      showFeedback('Reglas de gamificación actualizadas en vivo.');
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error guardando reglas de gamificación', 'error');
    } finally {
      setIsSavingRules(false);
    }
  };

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

  // ------------------------------------------------------------------------
  // Mesa de personal: permisos granulares por persona.
  // ------------------------------------------------------------------------

  const handleTogglePermission = async (
    row: StaffPermissionRow,
    permission: string,
    effect: 'grant' | 'revoke'
  ) => {
    try {
      await apiService.setStaffPermission(row.staff_id, permission, effect);
      showFeedback(
        effect === 'grant'
          ? `Permiso "${STAFF_PERMISSION_LABELS[permission] || permission}" otorgado a ${row.full_name}.`
          : `Permiso "${STAFF_PERMISSION_LABELS[permission] || permission}" retirado a ${row.full_name}.`
      );
      await loadStaff();
    } catch (err: any) {
      showFeedback(err.message || 'Error al modificar el permiso', 'error');
    }
  };

  const handleGrantPermission = async (row: StaffPermissionRow) => {
    const options = Object.keys(catalog.catalog)
      .map((key) => `${key} - ${catalog.catalog[key]}`)
      .join('\n');
    if (!options) {
      showFeedback('No hay catalogo de permisos disponible.', 'error');
      return;
    }
    const answer = prompt(
      `Permiso a otorgar a ${row.full_name}:\n\n${options}\n\nEscribe el codigo del permiso:`,
      ''
    );
    if (!answer || !answer.trim()) return;

    const raw = answer.trim().split(/\s+/)[0];
    const permission = Object.keys(catalog.catalog).find((key) => key === raw);
    if (!permission) {
      showFeedback(`Permiso desconocido: ${raw}`, 'error');
      return;
    }
    await handleTogglePermission(row, permission, 'grant');
  };

  const handleChangeRole = async (row: StaffPermissionRow, role: string) => {
    if (role === row.role) return;
    try {
      await apiService.updateStaffMember(row.staff_id, { role });
      showFeedback(`Rol de ${row.full_name} cambiado a ${STAFF_ROLE_LABELS[role] || role}.`);
      await loadStaff();
    } catch (err: any) {
      showFeedback(err.message || 'Error al cambiar el rol', 'error');
    }
  };

  const handleCreateMember = async () => {
    try {
      await apiService.createStaffMember({
        email: newMember.email.trim(),
        password: newMember.password,
        fullName: newMember.fullName.trim(),
        cedulaType: newMember.cedulaType,
        cedulaNumber: newMember.cedulaNumber.trim(),
        phone: newMember.phone.trim() || undefined,
        role: newMember.role,
        permissions: newMember.permissions,
      });
      showFeedback(`Miembro del personal creado con rol ${STAFF_ROLE_LABELS[newMember.role] || newMember.role}.`);
      setNewMember({
        email: '',
        password: '',
        fullName: '',
        cedulaType: 'V',
        cedulaNumber: '',
        phone: '',
        role: 'kyc_officer',
        permissions: {},
      });
      setStaffFormOpen(false);
      await loadStaff();
    } catch (err: any) {
      showFeedback(err.message || 'Error al crear el miembro del personal', 'error');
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
              onClick={() => {
                if (canReadKyc) loadKyc();
                if (canReadPayments) loadPayments();
                if (canManageStaff) loadStaff();
              }}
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
          {canReadKyc && (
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
          )}

          {canReadPayments && (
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
          )}

          {canManageGamification && (
          <button
            type="button"
            onClick={() => setActiveTab('gamification')}
            className={`flex-1 py-2.5 rounded-2xl flex items-center justify-center gap-2 transition ${
              activeTab === 'gamification'
                ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
                : 'bg-ubii-cardElevated text-slate-400 hover:text-white'
            }`}
          >
            <Trophy className="w-4 h-4" />
            <span>Reglas</span>
          </button>
          )}

          {canManageStaff && (
          <button
            type="button"
            onClick={() => setActiveTab('team')}
            className={`flex-1 py-2.5 rounded-2xl flex items-center justify-center gap-2 transition ${
              activeTab === 'team'
                ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
                : 'bg-ubii-cardElevated text-slate-400 hover:text-white'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Equipo</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              activeTab === 'team' ? 'bg-black text-white' : 'bg-slate-700 text-slate-300'
            }`}>
              {staffList.length}
            </span>
          </button>
          )}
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
                      {item.document_photo_url ? (
                        <div
                          onClick={() => setSelectedPhoto({ url: item.document_photo_url!, title: `Cédula: ${item.full_name}` })}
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
                      ) : (
                        <div className="rounded-2xl aspect-[4/3] bg-amber-500/5 border border-amber-500/20 flex flex-col items-center justify-center text-center p-2">
                          <AlertTriangle className="w-5 h-5 text-amber-400 mb-1" />
                          <span className="text-[10px] font-semibold text-amber-300">Sin foto de cédula</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">
                        Selfie Biométrico
                      </span>
                      {item.selfie_photo_url ? (
                        <div
                          onClick={() => setSelectedPhoto({ url: item.selfie_photo_url!, title: `Selfie: ${item.full_name}` })}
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
                      ) : (
                        <div className="rounded-2xl aspect-[4/3] bg-amber-500/5 border border-amber-500/20 flex flex-col items-center justify-center text-center p-2">
                          <AlertTriangle className="w-5 h-5 text-amber-400 mb-1" />
                          <span className="text-[10px] font-semibold text-amber-300">Sin selfie adjunto</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action buttons: cada uno exige su propio permiso */}
                  {(canApproveKyc || canRejectKyc) && (
                  <div className="flex gap-2 pt-1 border-t border-white/5">
                    {canRejectKyc && (
                    <button
                      type="button"
                      onClick={() => handleRejectKyc(item)}
                      disabled={processingId === item.profile_id}
                      className="flex-1 py-2.5 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Rechazar</span>
                    </button>
                    )}

                    {canApproveKyc && (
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
                    )}
                  </div>
                  )}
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

                  {/* Action buttons: cada uno exige su propio permiso */}
                  {(canApprovePayments || canRejectPayments) && (
                  <div className="flex gap-2 pt-1 border-t border-white/5">
                    {canRejectPayments && (
                    <button
                      type="button"
                      onClick={() => handleRejectPayment(pay)}
                      disabled={processingId === pay.payment_id}
                      className="flex-1 py-2.5 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Rechazar Pago</span>
                    </button>
                    )}

                    {canApprovePayments && (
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
                    )}
                  </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 3: MESA DE PERSONAL (permisos granulares) */}
        {activeTab === 'team' && (
          <div className="flex-1 overflow-y-auto space-y-3 pr-1 no-scrollbar py-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-400">
                Quien opera la mesa de verificacion KYC puede ser mas de una persona: el
                rol define el alcance por defecto y aqui se ajusta persona por persona.
              </p>
              <button
                type="button"
                onClick={() => setStaffFormOpen((v) => !v)}
                className="shrink-0 px-3 py-2 rounded-2xl bg-ubii-purple/20 text-ubii-purpleLight border border-ubii-purple/30 font-bold text-[11px] transition"
              >
                {staffFormOpen ? 'Cancelar alta' : '+ Alta de personal'}
              </button>
            </div>

            {staffFormOpen && (
              <div className="p-4 rounded-3xl bg-ubii-cardElevated border border-ubii-purple/30 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="email"
                    value={newMember.email}
                    onChange={(e) => setNewMember({ ...newMember, email: e.target.value })}
                    placeholder="correo@ubii.dev"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none focus:border-ubii-cyan"
                  />
                  <input
                    type="password"
                    value={newMember.password}
                    onChange={(e) => setNewMember({ ...newMember, password: e.target.value })}
                    placeholder="Contrasena (min. 8)"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none focus:border-ubii-cyan"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newMember.fullName}
                    onChange={(e) => setNewMember({ ...newMember, fullName: e.target.value })}
                    placeholder="Nombre y apellido"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none focus:border-ubii-cyan"
                  />
                  <input
                    type="tel"
                    value={newMember.phone}
                    onChange={(e) => setNewMember({ ...newMember, phone: e.target.value })}
                    placeholder="Telefono (opcional)"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none focus:border-ubii-cyan"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={newMember.cedulaType}
                    onChange={(e) => setNewMember({ ...newMember, cedulaType: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none"
                  >
                    <option value="V">V</option>
                    <option value="E">E</option>
                  </select>
                  <input
                    type="text"
                    value={newMember.cedulaNumber}
                    onChange={(e) => setNewMember({ ...newMember, cedulaNumber: e.target.value })}
                    placeholder="Cedula"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none focus:border-ubii-cyan"
                  />
                  <select
                    value={newMember.role}
                    onChange={(e) => setNewMember({ ...newMember, role: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white outline-none"
                  >
                    {Object.keys(STAFF_ROLE_LABELS).map((r) => (
                      <option key={r} value={r}>
                        {STAFF_ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>

                {Object.keys(catalog.catalog).length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] uppercase font-bold text-slate-400">
                      Permisos adicionales (ademas de los de su rol)
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.keys(catalog.catalog).map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setNewMember({
                              ...newMember,
                              permissions: {
                                ...newMember.permissions,
                                [key]: !newMember.permissions[key],
                              },
                            })
                          }
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition ${
                            newMember.permissions[key]
                              ? 'bg-ubii-cyan/20 text-ubii-cyan border-ubii-cyan/40'
                              : 'bg-black/40 text-slate-400 border-white/10'
                          }`}
                        >
                          {STAFF_PERMISSION_LABELS[key] || key}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleCreateMember}
                  className="w-full py-2.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-xs transition"
                >
                  Crear miembro del personal
                </button>
              </div>
            )}

            {isStaffLoading ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto text-ubii-cyan" />
                <p>Cargando personal...</p>
              </div>
            ) : (
              staffList.map((row) => (
                <div
                  key={row.staff_id}
                  className="p-4 rounded-3xl bg-ubii-cardElevated border border-white/5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-white text-sm">{row.full_name}</h3>
                      <span className="text-[11px] text-slate-400">{row.email}</span>
                    </div>
                    <div className="text-right">
                      <select
                        value={row.role}
                        onChange={(e) => handleChangeRole(row, e.target.value)}
                        className="px-2 py-1 rounded-lg bg-ubii-purple/20 text-ubii-purpleLight border border-ubii-purple/30 text-[10px] font-bold outline-none"
                      >
                        {Object.keys(STAFF_ROLE_LABELS).map((r) => (
                          <option key={r} value={r} className="bg-ubii-card text-white">
                            {STAFF_ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                      {row.status !== 'active' && (
                        <span className="block mt-1 text-[10px] text-amber-400 font-bold uppercase">
                          {row.status}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {row.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-300 border border-emerald-500/25 text-[10px] font-bold"
                      >
                        {STAFF_PERMISSION_LABELS[perm] || perm}
                        <button
                          type="button"
                          onClick={() => handleTogglePermission(row, perm, 'revoke')}
                          className="text-emerald-400 hover:text-rose-400 transition"
                          title="Quitar este permiso"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleGrantPermission(row)}
                      className="px-2 py-1 rounded-lg bg-ubii-cyan/10 text-ubii-cyan border border-ubii-cyan/25 text-[10px] font-bold transition"
                      title="Otorgar un permiso adicional"
                    >
                      + Permiso
                    </button>
                  </div>

                  {row.revoked.length > 0 && (
                    <p className="text-[10px] text-rose-300/80">
                      Retirados: {row.revoked.map((p) => STAFF_PERMISSION_LABELS[p] || p).join(', ')}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 3: GAMIFICATION RULES EDITOR */}
        {activeTab === 'gamification' && (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1 no-scrollbar py-2">
            {isRulesLoading || !gamificationRules ? (
              <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                <RefreshCw className="w-6 h-6 animate-spin mx-auto text-ubii-cyan" />
                <p>Cargando reglas de gamificación...</p>
              </div>
            ) : (() => {
              const defaultRates: Record<string, number> = {
                bronce: 0,
                plata: 0.035,
                oro: 0.02,
                platino: 0.01,
              };
              const rates = gamificationRules.tier_interest || defaultRates;
              const tiers = gamificationRules.tiers;
              const topTier = tiers[tiers.length - 1];
              const totalCuotasTop = topTier ? topTier.required_streak : 0;

              let totalProfitBeforeTop = 0;
              const tierMetrics = tiers.map((tier, idx) => {
                const rate = Number(rates[tier.id] ?? defaultRates[tier.id] ?? 0);
                const profitPer4wLoan = Number((tier.limit * rate).toFixed(2));
                const nextTier = tiers[idx + 1];
                const installmentsInTier = nextTier
                  ? Math.max(0, nextTier.required_streak - tier.required_streak)
                  : 4;
                const loansInTier = installmentsInTier / 4;
                const tierProfit = Number((loansInTier * profitPer4wLoan).toFixed(2));
                if (nextTier) totalProfitBeforeTop += tierProfit;
                return {
                  rate,
                  profitPer4wLoan,
                  installmentsInTier,
                  tierProfit,
                  isTop: !nextTier,
                };
              });

              const platinoCycleProfit = tierMetrics[tierMetrics.length - 1]?.profitPer4wLoan || 0;
              const isFastClimb = totalCuotasTop < 20;

              const tierStyles: Record<string, { border: string; badge: string; accent: string }> = {
                bronce: {
                  border: 'border-amber-600/40 bg-gradient-to-br from-amber-950/30 to-ubii-cardElevated',
                  badge: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
                  accent: 'text-amber-400',
                },
                plata: {
                  border: 'border-slate-400/35 bg-gradient-to-br from-slate-800/40 to-ubii-cardElevated',
                  badge: 'bg-slate-400/20 text-slate-200 border-slate-400/30',
                  accent: 'text-slate-200',
                },
                oro: {
                  border: 'border-yellow-400/40 bg-gradient-to-br from-yellow-950/25 to-ubii-cardElevated',
                  badge: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30',
                  accent: 'text-yellow-400',
                },
                platino: {
                  border: 'border-ubii-cyan/40 bg-gradient-to-br from-ubii-purpleDark/40 to-ubii-cardElevated',
                  badge: 'bg-ubii-cyan/20 text-ubii-cyan border-ubii-cyan/30',
                  accent: 'text-ubii-cyan',
                },
              };

              return (
                <div className="space-y-4">
                  {/* Proyección financiera en vivo */}
                  <div className="p-4 rounded-2xl bg-gradient-to-br from-ubii-purpleDark/50 via-ubii-cardElevated to-slate-900 border border-ubii-cyan/30 shadow-lg space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-400">
                          <TrendingUp className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="text-xs font-extrabold text-white block">
                            Proyección de Ganancias por Cliente
                          </span>
                          <span className="text-[10px] text-slate-400">
                            Calculado en vivo con préstamos de 4 semanas al cupo máximo
                          </span>
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${
                          isFastClimb
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                            : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                        }`}
                      >
                        {isFastClimb ? 'Riesgo: ascenso rápido' : 'Esquema sostenible'}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="p-2.5 rounded-xl bg-black/30 border border-white/5">
                        <span className="text-[10px] text-slate-400 block">Ganancia hasta Platino</span>
                        <span className="text-sm font-black text-emerald-400">
                          +${totalProfitBeforeTop.toFixed(2)}
                        </span>
                        <span className="text-[9px] text-slate-500 block">en {totalCuotasTop} cuotas</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-black/30 border border-white/5">
                        <span className="text-[10px] text-slate-400 block">Por ciclo en Platino</span>
                        <span className="text-sm font-black text-ubii-cyan">
                          +${platinoCycleProfit.toFixed(2)}
                        </span>
                        <span className="text-[9px] text-slate-500 block">cada 4 semanas</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-black/30 border border-white/5">
                        <span className="text-[10px] text-slate-400 block">Techo por cuota</span>
                        <span className="text-sm font-black text-white">
                          +{gamificationRules.points_per_installment} pts
                        </span>
                        <span className="text-[9px] text-slate-500 block">máx {gamificationRules.max_score} pts</span>
                      </div>
                    </div>
                  </div>

                  {/* Parámetros globales de puntuación */}
                  <div className="grid grid-cols-2 gap-3 p-4 rounded-2xl bg-ubii-cardElevated border border-white/10">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-300 block mb-1.5">
                        Puntos por cuota saldada
                      </label>
                      <NumberStepper
                        value={gamificationRules.points_per_installment}
                        min={0}
                        max={500}
                        step={5}
                        onChange={(val) =>
                          setGamificationRules({
                            ...gamificationRules,
                            points_per_installment: Math.round(val),
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-300 block mb-1.5">
                        Score máximo
                      </label>
                      <NumberStepper
                        value={gamificationRules.max_score}
                        min={100}
                        max={10000}
                        step={50}
                        onChange={(val) =>
                          setGamificationRules({
                            ...gamificationRules,
                            max_score: Math.round(val),
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* Tarjetas por nivel */}
                  <div className="space-y-3">
                    {tiers.map((tier, idx) => {
                      const style = tierStyles[tier.id] || tierStyles.bronce;
                      const m = tierMetrics[idx];
                      return (
                        <div
                          key={tier.id}
                          className={`p-4 rounded-2xl border ${style.border} space-y-3 transition`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Award className={`w-4 h-4 ${style.accent}`} />
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${style.badge}`}>
                                {tier.id}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                Tasa {(m.rate * 100).toFixed(1)}%/mes
                              </span>
                            </div>
                            <input
                              type="text"
                              value={tier.label}
                              onChange={(e) => {
                                const next = [...tiers];
                                next[idx] = { ...tier, label: e.target.value };
                                setGamificationRules({ ...gamificationRules, tiers: next });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-950/70 border border-white/10 focus:border-ubii-cyan outline-none text-xs font-semibold text-white w-48 text-right"
                            />
                          </div>

                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">Cupo ($ USD)</label>
                              <NumberStepper
                                value={tier.limit}
                                min={1}
                                step={10}
                                prefix="$"
                                onChange={(val) => {
                                  const next = [...tiers];
                                  next[idx] = { ...tier, limit: Number(val.toFixed(2)) };
                                  setGamificationRules({ ...gamificationRules, tiers: next });
                                }}
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">Cuotas req.</label>
                              <NumberStepper
                                value={tier.required_streak}
                                min={0}
                                step={1}
                                onChange={(val) => {
                                  const next = [...tiers];
                                  next[idx] = { ...tier, required_streak: Math.round(val) };
                                  setGamificationRules({ ...gamificationRules, tiers: next });
                                }}
                              />
                            </div>
                            <div>
                              <label className="text-[10px] text-slate-400 block mb-1">Score mín.</label>
                              <NumberStepper
                                value={tier.min_score}
                                min={0}
                                max={gamificationRules.max_score}
                                step={25}
                                onChange={(val) => {
                                  const next = [...tiers];
                                  next[idx] = { ...tier, min_score: Math.round(val) };
                                  setGamificationRules({ ...gamificationRules, tiers: next });
                                }}
                              />
                            </div>
                          </div>

                          {/* Ganancia estimada en este nivel */}
                          <div className="flex items-center justify-between pt-2 border-t border-white/5 text-[11px]">
                            <span className="text-slate-400">
                              Ganancia por préstamo (4 sem.):{' '}
                              <strong className="text-white">${m.profitPer4wLoan.toFixed(2)}</strong>
                            </span>
                            <span className="text-emerald-400 font-bold">
                              {m.isTop
                                ? `+$${m.tierProfit.toFixed(2)} / ciclo`
                                : `+$${m.tierProfit.toFixed(2)} (${m.installmentsInTier} cuotas)`}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={isSavingRules}
                    onClick={handleSaveRules}
                    className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-xs flex items-center justify-center gap-2 hover:opacity-95 transition shadow-lg disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{isSavingRules ? 'Guardando...' : 'Guardar Reglas de Gamificación'}</span>
                  </button>
                </div>
              );
            })()}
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
