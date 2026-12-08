import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  UserCheck,
  CheckCircle2,
  XCircle,
  RefreshCw,
  CreditCard,
  AlertTriangle,
  ZoomIn,
  Building2,
  Trophy,
  Save,
  TrendingUp,
  Award,
  Minus,
  Plus,
  X,
  Loader2,
} from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { useDialog } from '../hooks/useDialog';
import { formatDate, formatUSD } from '../utils/format';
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

const DEFAULT_REJECT_REASONS = {
  kyc: 'Documento de identidad no coincide o foto borrosa',
  payment: 'Referencia no acreditada en cuenta bancaria',
};

const formatRate = (rate: number): string =>
  `${(rate * 100).toLocaleString('es-VE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

const NumberStepper: React.FC<{
  value: number;
  min?: number;
  max?: number;
  step?: number;
  prefix?: string;
  onChange: (val: number) => void;
  label?: string;
}> = ({ value, min = 0, max, step = 1, prefix, onChange, label }) => {
  const clamp = (n: number) => {
    const low = Math.max(min, n);
    return max !== undefined ? Math.min(max, low) : low;
  };
  return (
    <div className="flex items-center rounded-sm bg-ubii-surface border border-ubii-border focus-within:border-ubii-accent overflow-hidden">
      <button
        type="button"
        onClick={() => onChange(clamp(value - step))}
        className="w-10 h-10 inline-flex items-center justify-center text-ubii-muted hover:text-ubii-ink hover:bg-ubii-inset transition-colors duration-150 ease-ubii shrink-0"
        aria-label={label ? `Disminuir ${label}` : 'Disminuir'}
      >
        <Minus className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
      <div className="flex-1 flex items-center justify-center min-w-0">
        {prefix && <span className="text-meta font-semibold text-ubii-muted mr-0.5">{prefix}</span>}
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          onChange={(e) => onChange(clamp(Number(e.target.value || 0)))}
          className="w-full py-1.5 bg-transparent text-center text-body font-semibold ubii-num text-ubii-ink [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
      </div>
      <button
        type="button"
        onClick={() => onChange(clamp(value + step))}
        className="w-10 h-10 inline-flex items-center justify-center text-ubii-muted hover:text-ubii-ink hover:bg-ubii-inset transition-colors duration-150 ease-ubii shrink-0"
        aria-label={label ? `Aumentar ${label}` : 'Aumentar'}
      >
        <Plus className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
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

  // Rechazo con motivo inline (en vez de prompt()): una fila a la vez.
  const [rejecting, setRejecting] = useState<{
    kind: 'kyc' | 'payment';
    id: string;
    label: string;
    reason: string;
  } | null>(null);

  // Otorgar permiso con selector inline (en vez de prompt()).
  const [grantingStaffId, setGrantingStaffId] = useState<string | null>(null);
  const [grantPermission, setGrantPermission] = useState<string>('');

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
      showFeedback(`Identidad de ${item.full_name} aprobada y línea de ${formatUSD(item.total_limit)} activada.`);
      await loadKyc();
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error al aprobar KYC', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  // Handle KYC Rejection (motivo capturado en el formulario inline)
  const handleRejectKyc = async (item: PendingKycItem, reason: string) => {
    if (!reason.trim()) return;

    setProcessingId(item.profile_id);
    try {
      await apiService.rejectKyc(item.profile_id, reason.trim(), reviewerId);
      showFeedback(`KYC de ${item.full_name} rechazado.`);
      setRejecting(null);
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
      showFeedback(`Pago de ${formatUSD(item.amount)} USD (Ref: ${item.reference_number}) conciliado y aprobado.`);
      await loadPayments();
      if (onActionComplete) onActionComplete();
    } catch (err: any) {
      showFeedback(err.message || 'Error al conciliar pago', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  // Handle Payment Rejection (motivo capturado en el formulario inline)
  const handleRejectPayment = async (item: PendingPaymentItem, reason: string) => {
    if (!reason.trim()) return;

    setProcessingId(item.payment_id);
    try {
      await apiService.rejectPayment(item.payment_id, reason.trim(), reviewerId);
      showFeedback('Pago rechazado y notificado.');
      setRejecting(null);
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
      setGrantingStaffId(null);
      setGrantPermission('');
      await loadStaff();
    } catch (err: any) {
      showFeedback(err.message || 'Error al modificar el permiso', 'error');
    }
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

  // La foto ampliada es un overlay anidado: Escape cierra solo este.
  useDialog(!!selectedPhoto, () => setSelectedPhoto(null));

  if (!isOpen) return null;

  const refreshActive = () => {
    if (canReadKyc) loadKyc();
    if (canReadPayments) loadPayments();
    if (canManageStaff) loadStaff();
  };

  const tabClass = (active: boolean) =>
    `flex-1 min-h-[44px] px-3 rounded-md border flex items-center justify-center gap-2 text-body whitespace-nowrap transition-colors duration-150 ease-ubii ${
      active
        ? 'bg-ubii-accent border-ubii-accent text-white font-semibold'
        : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
    }`;

  const countClass = (active: boolean) =>
    `ubii-num px-1.5 py-0.5 rounded-sm text-meta font-semibold ${
      active ? 'bg-white text-ubii-accent' : 'bg-ubii-inset text-ubii-ink'
    }`;

  const photoButton = (url: string, title: string, alt: string) => (
    <button
      type="button"
      onClick={() => setSelectedPhoto({ url, title })}
      aria-label={`Ampliar ${title.toLowerCase()}`}
      className="relative w-full rounded-md overflow-hidden aspect-[4/3] bg-ubii-inset border border-ubii-border group"
    >
      <img src={url} alt={alt} width={320} height={240} className="w-full h-full object-cover" />
      <span className="absolute bottom-2 right-2 w-9 h-9 rounded-sm bg-ubii-surface border border-ubii-border flex items-center justify-center text-ubii-ink">
        <ZoomIn className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
    </button>
  );

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Mesa de control"
      subtitle="Verificación KYC, conciliación bancaria y equipo"
      icon={<ShieldCheck className="w-5 h-5" strokeWidth={1.75} />}
      size="lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <span className="ubii-badge-neutral">Operador: {reviewerName || 'Oficial de cumplimiento'}</span>
          <button type="button" onClick={refreshActive} className="ubii-icon-btn" aria-label="Actualizar datos">
            <RefreshCw className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Resultado de la ultima accion */}
        {feedback && (
          <p role={feedback.type === 'error' ? 'alert' : 'status'} className={feedback.type === 'error' ? 'ubii-notice-danger' : 'ubii-notice-ok'}>
            {feedback.message}
          </p>
        )}

        {/* Pestanas con contadores */}
        <div role="tablist" aria-label="Bandejas de la mesa de control" className="flex flex-wrap gap-2">
          {canReadKyc && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'kyc'}
              onClick={() => setActiveTab('kyc')}
              className={tabClass(activeTab === 'kyc')}
            >
              <UserCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span>Verificación KYC</span>
              <span className={countClass(activeTab === 'kyc')}>{kycList.length}</span>
            </button>
          )}

          {canReadPayments && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'payments'}
              onClick={() => setActiveTab('payments')}
              className={tabClass(activeTab === 'payments')}
            >
              <CreditCard className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span>Conciliar pagos</span>
              <span className={countClass(activeTab === 'payments')}>{paymentList.length}</span>
            </button>
          )}

          {canManageGamification && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'gamification'}
              onClick={() => setActiveTab('gamification')}
              className={tabClass(activeTab === 'gamification')}
            >
              <Trophy className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span>Reglas</span>
            </button>
          )}

          {canManageStaff && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'team'}
              onClick={() => setActiveTab('team')}
              className={tabClass(activeTab === 'team')}
            >
              <Building2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span>Equipo</span>
              <span className={countClass(activeTab === 'team')}>{staffList.length}</span>
            </button>
          )}
        </div>

        {/* TAB 1: KYC */}
        {activeTab === 'kyc' && (
          <div className="space-y-3">
            {isKycLoading ? (
              <LoadingBlock label="Cargando solicitudes de verificación…" />
            ) : kycList.length === 0 ? (
              <EmptyBlock
                title="Bandeja KYC al día"
                message="No hay verificaciones de identidad pendientes de revisión."
              />
            ) : (
              kycList.map((item) => {
                const isProcessing = processingId === item.profile_id;
                const isRejecting = rejecting?.kind === 'kyc' && rejecting.id === item.profile_id;
                return (
                  <article key={item.profile_id} className="ubii-card p-4 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-h2 text-ubii-ink">{item.full_name}</h3>
                          <span className="ubii-badge-neutral">{item.tier ? item.tier : 'Semilla'}</span>
                        </div>
                        <p className="text-meta text-ubii-muted mt-0.5">
                          <span className="ubii-code">
                            {item.cedula_type}-{item.cedula_number}
                          </span>{' '}
                          · {item.phone}
                        </p>
                        {item.email && <p className="text-meta text-ubii-muted break-all">{item.email}</p>}
                      </div>

                      <div className="text-right shrink-0">
                        <span className="block text-meta text-ubii-muted">Ingreso declarado</span>
                        <span className="ubii-num text-body font-semibold text-ubii-ink">
                          {formatUSD(item.monthly_income)} USD
                        </span>
                      </div>
                    </div>

                    {/* Comparacion de fotos: documento vs selfie */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <span className="block text-meta font-semibold text-ubii-ink">Cédula de identidad</span>
                        {item.document_photo_url ? (
                          photoButton(item.document_photo_url, `Cédula: ${item.full_name}`, 'Foto de la cédula')
                        ) : (
                          <div className="rounded-md aspect-[4/3] bg-ubii-warn-bg border border-ubii-warn/30 flex flex-col items-center justify-center text-center p-2">
                            <AlertTriangle className="w-5 h-5 text-ubii-warn mb-1" strokeWidth={1.75} aria-hidden="true" />
                            <span className="text-meta font-semibold text-ubii-warn">Sin foto de cédula</span>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <span className="block text-meta font-semibold text-ubii-ink">Selfie en vivo</span>
                        {item.selfie_photo_url ? (
                          photoButton(item.selfie_photo_url, `Selfie: ${item.full_name}`, 'Selfie de verificación')
                        ) : (
                          <div className="rounded-md aspect-[4/3] bg-ubii-warn-bg border border-ubii-warn/30 flex flex-col items-center justify-center text-center p-2">
                            <AlertTriangle className="w-5 h-5 text-ubii-warn mb-1" strokeWidth={1.75} aria-hidden="true" />
                            <span className="text-meta font-semibold text-ubii-warn">Sin selfie adjunta</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Acciones: cada una exige su propio permiso */}
                    {(canApproveKyc || canRejectKyc) && !isRejecting && (
                      <div className="flex gap-2 pt-3 border-t border-ubii-border">
                        {canRejectKyc && (
                          <button
                            type="button"
                            onClick={() =>
                              setRejecting({
                                kind: 'kyc',
                                id: item.profile_id,
                                label: item.full_name,
                                reason: DEFAULT_REJECT_REASONS.kyc,
                              })
                            }
                            disabled={isProcessing}
                            className="ubii-btn-danger flex-1"
                          >
                            <XCircle className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                            <span>Rechazar</span>
                          </button>
                        )}

                        {canApproveKyc && (
                          <button
                            type="button"
                            onClick={() => handleApproveKyc(item)}
                            disabled={isProcessing}
                            className="ubii-btn-primary flex-1"
                          >
                            {isProcessing ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                                <span>Procesando…</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                                <span>Aprobar y activar línea</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    {isRejecting && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRejectKyc(item, rejecting.reason);
                        }}
                        className="pt-3 border-t border-ubii-border space-y-3"
                      >
                        <div>
                          <label htmlFor={`reject-kyc-${item.profile_id}`} className="ubii-label">
                            Motivo del rechazo para {item.full_name}
                          </label>
                          <textarea
                            id={`reject-kyc-${item.profile_id}`}
                            rows={2}
                            value={rejecting.reason}
                            onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })}
                            required
                            className="ubii-input h-auto py-2 resize-none"
                          />
                          <p className="ubii-help">El motivo queda en la bitácora y se le informa al solicitante.</p>
                        </div>
                        <div className="flex gap-2">
                          <button type="submit" disabled={isProcessing || !rejecting.reason.trim()} className="ubii-btn-danger flex-1">
                            {isProcessing ? 'Rechazando…' : 'Confirmar rechazo'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejecting(null)}
                            disabled={isProcessing}
                            className="ubii-btn-secondary flex-1"
                          >
                            Cancelar
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: CONCILIACION DE PAGOS */}
        {activeTab === 'payments' && (
          <div className="space-y-3">
            {isPaymentsLoading ? (
              <LoadingBlock label="Cargando pagos pendientes…" />
            ) : paymentList.length === 0 ? (
              <EmptyBlock title="Conciliación al día" message="No hay pagos pendientes por conciliar en este momento." />
            ) : (
              paymentList.map((pay) => {
                const isProcessing = processingId === pay.payment_id;
                const isRejecting = rejecting?.kind === 'payment' && rejecting.id === pay.payment_id;
                return (
                  <article key={pay.payment_id} className="ubii-card p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-h2 text-ubii-ink">{pay.user_full_name}</h3>
                        <p className="text-meta text-ubii-muted mt-0.5">
                          <span className="ubii-code">
                            {pay.cedula_type}-{pay.cedula_number}
                          </span>{' '}
                          · Préstamo <span className="ubii-code font-semibold text-ubii-ink">{pay.loan_number}</span> ·
                          Cuota {pay.installment_number} de {pay.total_installments}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="block text-meta text-ubii-muted">Monto a conciliar</span>
                        <span className="ubii-num text-h2 text-ubii-ink">{formatUSD(pay.amount)} USD</span>
                      </div>
                    </div>

                    <dl className="ubii-inset-box p-3 grid grid-cols-2 gap-x-4 gap-y-2 text-meta">
                      <div>
                        <dt className="text-ubii-muted">Banco de origen</dt>
                        <dd className="font-semibold text-ubii-ink mt-0.5">{pay.bank_origin || 'Banesco'}</dd>
                      </div>
                      <div>
                        <dt className="text-ubii-muted">Referencia bancaria</dt>
                        <dd className="ubii-code font-semibold text-ubii-ink mt-0.5">{pay.reference_number}</dd>
                      </div>
                      <div>
                        <dt className="text-ubii-muted">Método</dt>
                        <dd className="font-semibold text-ubii-ink mt-0.5">{pay.payment_method}</dd>
                      </div>
                      <div>
                        <dt className="text-ubii-muted">Fecha de registro</dt>
                        <dd className="font-semibold text-ubii-ink mt-0.5">{formatDate(pay.created_at)}</dd>
                      </div>
                    </dl>

                    {(canApprovePayments || canRejectPayments) && !isRejecting && (
                      <div className="flex gap-2 pt-3 border-t border-ubii-border">
                        {canRejectPayments && (
                          <button
                            type="button"
                            onClick={() =>
                              setRejecting({
                                kind: 'payment',
                                id: pay.payment_id,
                                label: pay.reference_number,
                                reason: DEFAULT_REJECT_REASONS.payment,
                              })
                            }
                            disabled={isProcessing}
                            className="ubii-btn-danger flex-1"
                          >
                            <XCircle className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                            <span>Rechazar pago</span>
                          </button>
                        )}

                        {canApprovePayments && (
                          <button
                            type="button"
                            onClick={() => handleApprovePayment(pay)}
                            disabled={isProcessing}
                            className="ubii-btn-primary flex-1"
                          >
                            {isProcessing ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                                <span>Procesando…</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                                <span>Conciliar pago</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    {isRejecting && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRejectPayment(pay, rejecting.reason);
                        }}
                        className="pt-3 border-t border-ubii-border space-y-3"
                      >
                        <div>
                          <label htmlFor={`reject-payment-${pay.payment_id}`} className="ubii-label">
                            Motivo del rechazo de la referencia {pay.reference_number}
                          </label>
                          <textarea
                            id={`reject-payment-${pay.payment_id}`}
                            rows={2}
                            value={rejecting.reason}
                            onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })}
                            required
                            className="ubii-input h-auto py-2 resize-none"
                          />
                        </div>
                        <div className="flex gap-2">
                          <button type="submit" disabled={isProcessing || !rejecting.reason.trim()} className="ubii-btn-danger flex-1">
                            {isProcessing ? 'Rechazando…' : 'Confirmar rechazo'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejecting(null)}
                            disabled={isProcessing}
                            className="ubii-btn-secondary flex-1"
                          >
                            Cancelar
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 3: MESA DE PERSONAL (permisos granulares) */}
        {activeTab === 'team' && (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <p className="text-meta text-ubii-muted">
                El rol define el alcance por defecto; aquí se ajusta persona por persona.
              </p>
              <button
                type="button"
                onClick={() => setStaffFormOpen((v) => !v)}
                className="ubii-btn-secondary shrink-0"
              >
                {staffFormOpen ? 'Cancelar alta' : 'Alta de personal'}
              </button>
            </div>

            {staffFormOpen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCreateMember();
                }}
                className="ubii-card p-4 space-y-3"
              >
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="staff-email" className="ubii-label">
                      Correo
                    </label>
                    <input
                      id="staff-email"
                      type="email"
                      autoComplete="off"
                      spellCheck={false}
                      value={newMember.email}
                      onChange={(e) => setNewMember({ ...newMember, email: e.target.value })}
                      placeholder="correo@ubii.dev"
                      required
                      className="ubii-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="staff-password" className="ubii-label">
                      Contraseña (mínimo 8)
                    </label>
                    <input
                      id="staff-password"
                      type="password"
                      autoComplete="new-password"
                      value={newMember.password}
                      onChange={(e) => setNewMember({ ...newMember, password: e.target.value })}
                      required
                      className="ubii-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="staff-full-name" className="ubii-label">
                      Nombre y apellido
                    </label>
                    <input
                      id="staff-full-name"
                      type="text"
                      autoComplete="off"
                      value={newMember.fullName}
                      onChange={(e) => setNewMember({ ...newMember, fullName: e.target.value })}
                      required
                      className="ubii-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="staff-phone" className="ubii-label">
                      Teléfono (opcional)
                    </label>
                    <input
                      id="staff-phone"
                      type="tel"
                      autoComplete="off"
                      value={newMember.phone}
                      onChange={(e) => setNewMember({ ...newMember, phone: e.target.value })}
                      className="ubii-input ubii-num"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="staff-cedula-type" className="ubii-label">
                      Tipo
                    </label>
                    <select
                      id="staff-cedula-type"
                      value={newMember.cedulaType}
                      onChange={(e) => setNewMember({ ...newMember, cedulaType: e.target.value })}
                      className="ubii-input"
                    >
                      <option value="V">V</option>
                      <option value="E">E</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="staff-cedula-number" className="ubii-label">
                      Cédula
                    </label>
                    <input
                      id="staff-cedula-number"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={newMember.cedulaNumber}
                      onChange={(e) => setNewMember({ ...newMember, cedulaNumber: e.target.value })}
                      required
                      className="ubii-input ubii-num"
                    />
                  </div>
                  <div>
                    <label htmlFor="staff-role" className="ubii-label">
                      Rol
                    </label>
                    <select
                      id="staff-role"
                      value={newMember.role}
                      onChange={(e) => setNewMember({ ...newMember, role: e.target.value })}
                      className="ubii-input"
                    >
                      {Object.keys(STAFF_ROLE_LABELS).map((r) => (
                        <option key={r} value={r}>
                          {STAFF_ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {Object.keys(catalog.catalog).length > 0 && (
                  <fieldset>
                    <legend className="ubii-label">Permisos adicionales (además de los de su rol)</legend>
                    <div className="flex flex-wrap gap-2">
                      {Object.keys(catalog.catalog).map((key) => {
                        const selected = !!newMember.permissions[key];
                        return (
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
                            aria-pressed={selected}
                            className={`min-h-[36px] px-2.5 rounded-sm border text-meta font-semibold transition-colors duration-150 ease-ubii ${
                              selected
                                ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                                : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                            }`}
                          >
                            {STAFF_PERMISSION_LABELS[key] || key}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                <button type="submit" className="ubii-btn-primary w-full">
                  Crear miembro del personal
                </button>
              </form>
            )}

            {isStaffLoading ? (
              <LoadingBlock label="Cargando personal…" />
            ) : (
              staffList.map((row) => {
                const isGranting = grantingStaffId === row.staff_id;
                const grantable = Object.keys(catalog.catalog).filter((key) => !row.permissions.includes(key));
                return (
                  <article key={row.staff_id} className="ubii-card p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-h2 text-ubii-ink">{row.full_name}</h3>
                        <p className="text-meta text-ubii-muted break-all">{row.email}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <label htmlFor={`role-${row.staff_id}`} className="sr-only">
                          Rol de {row.full_name}
                        </label>
                        <select
                          id={`role-${row.staff_id}`}
                          value={row.role}
                          onChange={(e) => handleChangeRole(row, e.target.value)}
                          className="ubii-input h-10 w-auto text-meta"
                        >
                          {Object.keys(STAFF_ROLE_LABELS).map((r) => (
                            <option key={r} value={r}>
                              {STAFF_ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                        {row.status !== 'active' && <span className="ubii-badge-warn mt-1">{row.status}</span>}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {row.permissions.map((perm) => (
                        <span key={perm} className="ubii-badge-ok pr-1">
                          {STAFF_PERMISSION_LABELS[perm] || perm}
                          <button
                            type="button"
                            onClick={() => handleTogglePermission(row, perm, 'revoke')}
                            className="w-6 h-6 -my-0.5 inline-flex items-center justify-center rounded-sm text-ubii-ok hover:bg-ubii-ok/15 transition-colors duration-150 ease-ubii"
                            aria-label={`Quitar el permiso ${STAFF_PERMISSION_LABELS[perm] || perm} a ${row.full_name}`}
                          >
                            <X className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                      {!isGranting && (
                        <button
                          type="button"
                          onClick={() => {
                            setGrantingStaffId(row.staff_id);
                            setGrantPermission(grantable[0] || '');
                          }}
                          disabled={grantable.length === 0}
                          className="ubii-badge border-dashed border-ubii-accent text-ubii-accent hover:bg-ubii-inset transition-colors duration-150 ease-ubii disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                          Permiso
                        </button>
                      )}
                    </div>

                    {isGranting && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (grantPermission) handleTogglePermission(row, grantPermission, 'grant');
                        }}
                        className="ubii-inset-box p-3 flex flex-wrap items-end gap-2"
                      >
                        <div className="flex-1 min-w-[200px]">
                          <label htmlFor={`grant-${row.staff_id}`} className="ubii-label">
                            Permiso a otorgar a {row.full_name}
                          </label>
                          <select
                            id={`grant-${row.staff_id}`}
                            value={grantPermission}
                            onChange={(e) => setGrantPermission(e.target.value)}
                            className="ubii-input"
                          >
                            {grantable.map((key) => (
                              <option key={key} value={key}>
                                {STAFF_PERMISSION_LABELS[key] || key} ({key})
                              </option>
                            ))}
                          </select>
                        </div>
                        <button type="submit" disabled={!grantPermission} className="ubii-btn-primary">
                          Otorgar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setGrantingStaffId(null);
                            setGrantPermission('');
                          }}
                          className="ubii-btn-secondary"
                        >
                          Cancelar
                        </button>
                      </form>
                    )}

                    {row.revoked.length > 0 && (
                      <p className="text-meta text-ubii-danger">
                        Retirados: {row.revoked.map((p) => STAFF_PERMISSION_LABELS[p] || p).join(', ')}
                      </p>
                    )}
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 4: REGLAS DE GAMIFICACION */}
        {activeTab === 'gamification' && (
          <div className="space-y-4">
            {isRulesLoading || !gamificationRules ? (
              <LoadingBlock label="Cargando reglas de gamificación…" />
            ) : (
              (() => {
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

                return (
                  <div className="space-y-4">
                    {/* Proyeccion financiera en vivo */}
                    <div className="ubii-card p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <TrendingUp className="w-5 h-5 text-ubii-accent shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                          <div>
                            <h3 className="text-h2 text-ubii-ink">Proyección de ganancias por cliente</h3>
                            <p className="text-meta text-ubii-muted">
                              Calculada en vivo con préstamos de 4 semanas al cupo máximo.
                            </p>
                          </div>
                        </div>
                        <span className={isFastClimb ? 'ubii-badge-danger shrink-0' : 'ubii-badge-ok shrink-0'}>
                          {isFastClimb ? 'Riesgo: ascenso rápido' : 'Esquema sostenible'}
                        </span>
                      </div>

                      <dl className="grid grid-cols-3 gap-3 text-meta">
                        <div className="ubii-inset-box p-2.5">
                          <dt className="text-ubii-muted">Ganancia hasta Platino</dt>
                          <dd className="ubii-num text-body font-semibold text-ubii-ink mt-0.5">
                            +{formatUSD(totalProfitBeforeTop)}
                          </dd>
                          <dd className="text-ubii-muted">en {totalCuotasTop} cuotas</dd>
                        </div>
                        <div className="ubii-inset-box p-2.5">
                          <dt className="text-ubii-muted">Por ciclo en Platino</dt>
                          <dd className="ubii-num text-body font-semibold text-ubii-ink mt-0.5">
                            +{formatUSD(platinoCycleProfit)}
                          </dd>
                          <dd className="text-ubii-muted">cada 4 semanas</dd>
                        </div>
                        <div className="ubii-inset-box p-2.5">
                          <dt className="text-ubii-muted">Techo por cuota</dt>
                          <dd className="ubii-num text-body font-semibold text-ubii-ink mt-0.5">
                            +{gamificationRules.points_per_installment} pts
                          </dd>
                          <dd className="text-ubii-muted">máx. {gamificationRules.max_score} pts</dd>
                        </div>
                      </dl>
                    </div>

                    {/* Parametros globales de puntuacion */}
                    <div className="ubii-card p-4 grid sm:grid-cols-2 gap-3">
                      <div>
                        <span className="ubii-label">Puntos por cuota saldada</span>
                        <NumberStepper
                          value={gamificationRules.points_per_installment}
                          min={0}
                          max={500}
                          step={5}
                          label="Puntos por cuota saldada"
                          onChange={(val) =>
                            setGamificationRules({
                              ...gamificationRules,
                              points_per_installment: Math.round(val),
                            })
                          }
                        />
                      </div>
                      <div>
                        <span className="ubii-label">Score máximo</span>
                        <NumberStepper
                          value={gamificationRules.max_score}
                          min={100}
                          max={10000}
                          step={50}
                          label="Score máximo"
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
                        const m = tierMetrics[idx];
                        return (
                          <div key={tier.id} className="ubii-card p-4 space-y-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2 min-w-0">
                                <Award className="w-5 h-5 text-ubii-brass shrink-0" strokeWidth={1.75} aria-hidden="true" />
                                <span className="ubii-badge-neutral">{tier.id}</span>
                                <span className="ubii-num text-meta text-ubii-muted">Tasa {formatRate(m.rate)}/mes</span>
                              </div>
                              <div className="min-w-0">
                                <label htmlFor={`tier-label-${tier.id}`} className="sr-only">
                                  Nombre del nivel {tier.id}
                                </label>
                                <input
                                  id={`tier-label-${tier.id}`}
                                  type="text"
                                  value={tier.label}
                                  onChange={(e) => {
                                    const next = [...tiers];
                                    next[idx] = { ...tier, label: e.target.value };
                                    setGamificationRules({ ...gamificationRules, tiers: next });
                                  }}
                                  className="ubii-input h-10 w-48 text-meta text-right"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <span className="ubii-label">Cupo (USD)</span>
                                <NumberStepper
                                  value={tier.limit}
                                  min={1}
                                  step={10}
                                  prefix="$"
                                  label={`Cupo del nivel ${tier.id}`}
                                  onChange={(val) => {
                                    const next = [...tiers];
                                    next[idx] = { ...tier, limit: Number(val.toFixed(2)) };
                                    setGamificationRules({ ...gamificationRules, tiers: next });
                                  }}
                                />
                              </div>
                              <div>
                                <span className="ubii-label">Cuotas req.</span>
                                <NumberStepper
                                  value={tier.required_streak}
                                  min={0}
                                  step={1}
                                  label={`Cuotas requeridas del nivel ${tier.id}`}
                                  onChange={(val) => {
                                    const next = [...tiers];
                                    next[idx] = { ...tier, required_streak: Math.round(val) };
                                    setGamificationRules({ ...gamificationRules, tiers: next });
                                  }}
                                />
                              </div>
                              <div>
                                <span className="ubii-label">Score mín.</span>
                                <NumberStepper
                                  value={tier.min_score}
                                  min={0}
                                  max={gamificationRules.max_score}
                                  step={25}
                                  label={`Score mínimo del nivel ${tier.id}`}
                                  onChange={(val) => {
                                    const next = [...tiers];
                                    next[idx] = { ...tier, min_score: Math.round(val) };
                                    setGamificationRules({ ...gamificationRules, tiers: next });
                                  }}
                                />
                              </div>
                            </div>

                            {/* Ganancia estimada en este nivel */}
                            <div className="flex items-center justify-between gap-3 pt-2 border-t border-ubii-border text-meta">
                              <span className="text-ubii-muted">
                                Ganancia por préstamo (4 semanas):{' '}
                                <strong className="ubii-num font-semibold text-ubii-ink">{formatUSD(m.profitPer4wLoan)}</strong>
                              </span>
                              <span className="ubii-num font-semibold text-ubii-ok">
                                {m.isTop
                                  ? `+${formatUSD(m.tierProfit)} / ciclo`
                                  : `+${formatUSD(m.tierProfit)} (${m.installmentsInTier} cuotas)`}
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
                      className="ubii-btn-primary w-full"
                    >
                      {isSavingRules ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Guardando…</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                          <span>Guardar reglas de gamificación</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })()
            )}
          </div>
        )}
      </div>

      {/* Foto ampliada */}
      {selectedPhoto && (
        <div
          className="fixed inset-0 z-[70] bg-[rgba(18,24,27,0.75)] flex items-center justify-center p-4"
          onClick={() => setSelectedPhoto(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedPhoto.title}
            className="max-w-lg w-full bg-ubii-surface border border-ubii-border rounded-lg shadow-overlay p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 className="text-h2 text-ubii-ink">{selectedPhoto.title}</h3>
              <button
                type="button"
                onClick={() => setSelectedPhoto(null)}
                className="ubii-icon-btn -m-2"
                aria-label="Cerrar foto"
              >
                <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
            <img src={selectedPhoto.url} alt={selectedPhoto.title} className="w-full h-auto max-h-[70vh] object-contain rounded-sm" />
          </div>
        </div>
      )}
    </ModalShell>
  );
};

const LoadingBlock: React.FC<{ label: string }> = ({ label }) => (
  <div className="space-y-2" aria-live="polite">
    <span className="sr-only">{label}</span>
    <div className="ubii-skeleton h-28" />
    <div className="ubii-skeleton h-28" />
  </div>
);

const EmptyBlock: React.FC<{ title: string; message: string }> = ({ title, message }) => (
  <div className="ubii-card p-8 text-center">
    <CheckCircle2 className="w-8 h-8 text-ubii-ok mx-auto" strokeWidth={1.75} aria-hidden="true" />
    <p className="text-h2 text-ubii-ink mt-3">{title}</p>
    <p className="text-meta text-ubii-muted mt-1">{message}</p>
  </div>
);
