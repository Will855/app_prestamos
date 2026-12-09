import React from 'react';
import {
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  CloudOff,
  CloudUpload,
  Users,
  Banknote,
  ChevronRight,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import { useUbiiStaff } from '../hooks/useUbiiStaff';
import type { StaffPortfolio } from '../services/staffService';
import { STAFF_ROLE_LABELS } from '../services/permissions';
import { formatUSD } from '../utils/format';

interface StaffHomeViewProps {
  onNavigateTab: (tab: 'portfolio' | 'borrowers' | 'delinquency' | 'audit') => void;
  onToast?: (msg: string) => void;
}

const fmt = formatUSD;

/**
 * Dashboard del prestamista.
 *
 * Es la pantalla de entrada del contexto de personal: de un vistazo dice
 * cuanto tiene colocado, cuanto falta por cobrar, cuanto cobró hoy y si hay
 * algo atascado esperando conciliacion.
 */
export function StaffHomeView({ onNavigateTab, onToast }: StaffHomeViewProps) {
  const staff = useUbiiStaff({ onToast });

  if (staff.isLoading && !staff.portfolio) {
    return (
      <section className="px-4 md:px-0 py-4 md:py-6 space-y-4" aria-busy="true">
        <div>
          <h1 className="text-h1 text-ubii-ink">Mi cartera</h1>
          <p className="text-meta text-ubii-muted mt-1">Cargando tu cartera…</p>
        </div>
        <div className="ubii-skeleton h-36" />
        <div className="ubii-skeleton h-24" />
      </section>
    );
  }

  if (staff.error && !staff.identity) {
    return (
      <section className="px-4 md:px-0 py-4 md:py-6">
        <div className="ubii-card p-6 text-center">
          <ShieldAlert className="w-8 h-8 text-ubii-danger mx-auto" strokeWidth={1.75} aria-hidden="true" />
          <h1 className="text-h2 text-ubii-ink mt-3">Acceso de personal no disponible</h1>
          <p className="text-meta text-ubii-muted mt-1">{staff.error}</p>
        </div>
      </section>
    );
  }

  const p: StaffPortfolio['portfolio'] = staff.portfolio?.portfolio || {
    totalLoans: 0,
    activeLoans: 0,
    overdueLoans: 0,
    paidLoans: 0,
    disbursedAmount: 0,
    outstandingAmount: 0,
    collectedAmount: 0,
  };
  const t = staff.portfolio?.today || {
    disbursedToday: 0,
    collectedToday: 0,
    pendingReconciliation: 0,
  };

  return (
    <section className="px-4 md:px-0 py-4 md:py-6 space-y-4 md:space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-ubii-ink">Mi cartera</h1>
          <p className="text-meta text-ubii-muted mt-1">
            {staff.identity?.fullName}
            {staff.identity?.branch ? ` · ${staff.identity.branch.name}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => staff.refreshAll()}
          className="ubii-icon-btn"
          aria-label="Actualizar cartera"
        >
          <RefreshCw className={`w-5 h-5 ${staff.isLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      {/* Avisos de estado: red y cola de sincronizacion */}
      {(staff.isOffline || staff.queuePending > 0) && (
        <div role="status" className={staff.isOffline ? 'ubii-notice-warn' : 'ubii-notice-info'}>
          {staff.isOffline ? (
            <CloudOff className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <CloudUpload className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          )}
          <div>
            <p className="text-body font-semibold">
              {staff.isOffline
                ? 'Modo sin conexión'
                : `${staff.queuePending} ${staff.queuePending === 1 ? 'operación pendiente' : 'operaciones pendientes'} de enviar`}
            </p>
            <p className="text-meta mt-0.5">
              {staff.isOffline
                ? 'Tu trabajo se guarda en el dispositivo y se envía solo cuando vuelva la señal.'
                : staff.queueFailed > 0
                ? `${staff.queueFailed} no se pudieron enviar. Revisa la bandeja de sincronización.`
                : 'Se están enviando al servidor.'}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 md:gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 space-y-4 min-w-0">
          {/* Saldo por cobrar: unica superficie de tinta en la vista */}
          <div className="ubii-ledger p-5">
            <p className="text-meta text-ubii-ground/75">Saldo por cobrar</p>
            <p className="text-figure ubii-num text-ubii-ground mt-1 break-words">{fmt(p.outstandingAmount)}</p>
            <dl className="mt-4 pt-4 border-t border-ubii-ledger-border grid grid-cols-1 sm:grid-cols-3 gap-3 text-meta">
              <div>
                <dt className="text-ubii-ground/70">Colocado</dt>
                <dd className="ubii-num font-semibold text-ubii-ground mt-0.5">{fmt(p.disbursedAmount)}</dd>
              </div>
              <div>
                <dt className="text-ubii-ground/70">Cobrado</dt>
                <dd className="ubii-num font-semibold text-ubii-ground mt-0.5">{fmt(p.collectedAmount)}</dd>
              </div>
              <div>
                <dt className="text-ubii-ground/70">Créditos activos</dt>
                <dd className="ubii-num font-semibold text-ubii-ground mt-0.5">{p.activeLoans}</dd>
              </div>
            </dl>
          </div>

          {/* Actividad de hoy */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onNavigateTab('portfolio')}
              className="ubii-card p-4 min-w-0 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60 active:bg-ubii-inset"
            >
              <Banknote className="w-5 h-5 text-ubii-ok" strokeWidth={1.75} aria-hidden="true" />
              <span className="block text-meta text-ubii-muted mt-2">Cobrado hoy</span>
              <span className="block text-h2 ubii-num text-ubii-ink mt-0.5">{fmt(t.collectedToday)}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('portfolio')}
              className="ubii-card p-4 min-w-0 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60 active:bg-ubii-inset"
            >
              <TrendingUp className="w-5 h-5 text-ubii-accent" strokeWidth={1.75} aria-hidden="true" />
              <span className="block text-meta text-ubii-muted mt-2">Colocado hoy</span>
              <span className="block text-h2 ubii-num text-ubii-ink mt-0.5">{fmt(t.disbursedToday)}</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4 min-w-0">
          {/* Alertas que exigen accion */}
          {(p.overdueLoans > 0 || t.pendingReconciliation > 0) && (
            <div className="space-y-2">
              {p.overdueLoans > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('delinquency')}
                  className="w-full p-3.5 rounded-md bg-ubii-danger-bg border border-ubii-danger/30 flex items-center gap-3 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-danger-bg/70"
                >
                  <AlertTriangle className="w-5 h-5 text-ubii-danger shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-body font-semibold text-ubii-ink">
                      {p.overdueLoans} {p.overdueLoans === 1 ? 'crédito en mora' : 'créditos en mora'}
                    </span>
                    <span className="block text-meta text-ubii-muted">Revisa los vencimientos y agenda la cobranza</span>
                  </span>
                  <ChevronRight className="w-5 h-5 text-ubii-danger shrink-0" strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}

              {t.pendingReconciliation > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('portfolio')}
                  className="w-full p-3.5 rounded-md bg-ubii-warn-bg border border-ubii-warn/30 flex items-center gap-3 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-warn-bg/70"
                >
                  <Wallet className="w-5 h-5 text-ubii-warn shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-body font-semibold text-ubii-ink">
                      {t.pendingReconciliation} {t.pendingReconciliation === 1 ? 'pago por conciliar' : 'pagos por conciliar'}
                    </span>
                    <span className="block text-meta text-ubii-muted">Comprobantes recibidos que aún no has validado</span>
                  </span>
                  <ChevronRight className="w-5 h-5 text-ubii-warn shrink-0" strokeWidth={1.75} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* Accesos rapidos */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onNavigateTab('borrowers')}
              className="ubii-card p-3.5 flex items-center gap-3 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60 active:bg-ubii-inset"
            >
              <Users className="w-5 h-5 text-ubii-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-body font-semibold text-ubii-ink">Prestatarios</span>
                <span className="block text-meta text-ubii-muted">{staff.borrowers.length} en cartera</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('delinquency')}
              className="ubii-card p-3.5 flex items-center gap-3 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60 active:bg-ubii-inset"
            >
              <AlertTriangle className="w-5 h-5 text-ubii-warn shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-body font-semibold text-ubii-ink">Morosidad</span>
                <span className="block text-meta text-ubii-muted">{staff.delinquency.length} cuotas</span>
              </span>
            </button>
          </div>

          {/* Rol del prestamista */}
          {staff.identity && (
            <dl className="border-t border-ubii-border pt-3 flex flex-wrap gap-x-6 gap-y-1 text-meta text-ubii-muted">
              <div className="flex gap-1.5">
                <dt className="font-semibold text-ubii-ink">Rol</dt>
                <dd>{STAFF_ROLE_LABELS[staff.identity.role] || staff.identity.role}</dd>
              </div>
              {staff.identity.branch && (
                <div className="flex gap-1.5">
                  <dt className="font-semibold text-ubii-ink">Sucursal</dt>
                  <dd>{staff.identity.branch.name}</dd>
                </div>
              )}
              {staff.identity.commissionRate > 0 && (
                <div className="flex gap-1.5">
                  <dt className="font-semibold text-ubii-ink">Comisión</dt>
                  <dd className="ubii-num">
                    {(staff.identity.commissionRate * 100).toLocaleString('es-VE', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                    %
                  </dd>
                </div>
              )}
            </dl>
          )}
        </div>
      </div>
    </section>
  );
}
