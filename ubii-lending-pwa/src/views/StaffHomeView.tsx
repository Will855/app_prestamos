import React from 'react';
import {
  Wallet,
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  CloudOff,
  CloudUpload,
  Users,
  Banknote,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import { useUbiiStaff } from '../hooks/useUbiiStaff';
import type { StaffPortfolio } from '../services/staffService';

interface StaffHomeViewProps {
  onNavigateTab: (tab: 'portfolio' | 'borrowers' | 'delinquency' | 'audit') => void;
  onToast?: (msg: string) => void;
}

const fmt = (n: number | string | undefined | null): string =>
  `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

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
      <main className="p-5 animate-fade-in space-y-4 pb-20">
        <div className="pt-2">
          <h1 className="text-xl font-extrabold text-white">Mi Cartera</h1>
          <p className="text-xs text-slate-400">Cargando tu cartera...</p>
        </div>
        <div className="h-32 rounded-3xl bg-ubii-card border border-ubii-border animate-pulse" />
        <div className="h-24 rounded-3xl bg-ubii-card border border-ubii-border animate-pulse" />
      </main>
    );
  }

  if (staff.error && !staff.identity) {
    return (
      <main className="p-5 animate-fade-in pb-20">
        <div className="p-6 rounded-3xl bg-ubii-card border border-rose-500/30 text-center space-y-3">
          <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
          <h2 className="text-sm font-bold text-white">Acceso de personal no disponible</h2>
          <p className="text-xs text-slate-400">{staff.error}</p>
        </div>
      </main>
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
    <main className="p-5 animate-fade-in space-y-4 pb-20">
      {/* Cabecera del prestamista */}
      <div className="pt-2 flex items-start justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-white">Mi Cartera</h1>
          <p className="text-xs text-slate-400">
            {staff.identity?.fullName}
            {staff.identity?.branch ? ` · ${staff.identity.branch.name}` : ''}
          </p>
        </div>
        <button
          onClick={() => staff.refreshAll()}
          className="p-2.5 rounded-xl bg-ubii-card border border-ubii-border text-slate-400 hover:text-white transition"
          title="Actualizar"
        >
          <RefreshCw className={`w-4 h-4 ${staff.isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Avisos de estado: red y cola de sincronizacion */}
      {(staff.isOffline || staff.queuePending > 0) && (
        <div
          className={`p-3.5 rounded-2xl border flex items-start gap-3 text-xs ${
            staff.isOffline
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              : 'bg-ubii-cyan/10 border-ubii-cyan/30 text-ubii-cyan'
          }`}
        >
          {staff.isOffline ? (
            <CloudOff className="w-4 h-4 flex-shrink-0 mt-0.5" />
          ) : (
            <CloudUpload className="w-4 h-4 flex-shrink-0 mt-0.5" />
          )}
          <div className="flex-1">
            <span className="font-bold block">
              {staff.isOffline
                ? 'Modo sin conexion'
                : `${staff.queuePending} operacion(es) pendiente(s) de enviar`}
            </span>
            <span className="text-[11px] opacity-80">
              {staff.isOffline
                ? 'Tu trabajo se guarda en el dispositivo y se envia solo cuando vuelva la senal.'
                : staff.queueFailed > 0
                ? `${staff.queueFailed} no se pudieron enviar. Revisa la bandeja de sincronizacion.`
                : 'Se estan enviando al servidor.'}
            </span>
          </div>
        </div>
      )}

      {/* Saldo por cobrar */}
      <div className="p-5 rounded-3xl bg-ubii-card-gradient border border-white/10 shadow-ubii-purple">
        <span className="text-[10px] uppercase font-bold tracking-wider text-white/70 block">
          Saldo por cobrar
        </span>
        <span className="text-4xl font-black text-white block mt-1">
          {fmt(p.outstandingAmount)}
        </span>
        <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-white/15">
          <div>
            <span className="text-[10px] text-white/60 block">Colocado</span>
            <span className="text-sm font-bold text-white">{fmt(p.disbursedAmount)}</span>
          </div>
          <div>
            <span className="text-[10px] text-white/60 block">Cobrado</span>
            <span className="text-sm font-bold text-emerald-300">{fmt(p.collectedAmount)}</span>
          </div>
          <div>
            <span className="text-[10px] text-white/60 block">Creditos</span>
            <span className="text-sm font-bold text-white">{p.activeLoans}</span>
          </div>
        </div>
      </div>

      {/* Actividad de hoy */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onNavigateTab('portfolio')}
          className="p-4 rounded-2xl bg-ubii-card border border-ubii-border text-left hover:border-ubii-cyan/40 transition"
        >
          <div className="w-9 h-9 rounded-xl bg-ubii-emerald/20 flex items-center justify-center mb-2">
            <Banknote className="w-4 h-4 text-ubii-emerald" />
          </div>
          <span className="text-[10px] text-slate-400 block uppercase">Cobrado hoy</span>
          <span className="text-lg font-black text-ubii-emerald block">
            {fmt(t.collectedToday)}
          </span>
        </button>

        <button
          onClick={() => onNavigateTab('portfolio')}
          className="p-4 rounded-2xl bg-ubii-card border border-ubii-border text-left hover:border-ubii-cyan/40 transition"
        >
          <div className="w-9 h-9 rounded-xl bg-ubii-purple/20 flex items-center justify-center mb-2">
            <TrendingUp className="w-4 h-4 text-ubii-purpleLight" />
          </div>
          <span className="text-[10px] text-slate-400 block uppercase">Colocado hoy</span>
          <span className="text-lg font-black text-white block">{fmt(t.disbursedToday)}</span>
        </button>
      </div>

      {/* Alertas que exigen accion */}
      {(p.overdueLoans > 0 || t.pendingReconciliation > 0) && (
        <div className="space-y-2.5">
          {p.overdueLoans > 0 && (
            <button
              onClick={() => onNavigateTab('delinquency')}
              className="w-full p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center gap-3 text-left hover:bg-rose-500/15 transition"
            >
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-400" />
              </div>
              <div className="flex-1">
                <span className="text-sm font-bold text-white block">
                  {p.overdueLoans} credito(s) en mora
                </span>
                <span className="text-[11px] text-slate-400">
                  Revisa los vencimientos y agenda la cobranza
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500 flex-shrink-0" />
            </button>
          )}

          {t.pendingReconciliation > 0 && (
            <button
              onClick={() => onNavigateTab('portfolio')}
              className="w-full p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-3 text-left hover:bg-amber-500/15 transition"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center flex-shrink-0">
                <Wallet className="w-5 h-5 text-amber-400" />
              </div>
              <div className="flex-1">
                <span className="text-sm font-bold text-white block">
                  {t.pendingReconciliation} pago(s) por conciliar
                </span>
                <span className="text-[11px] text-slate-400">
                  Comprobantes recibidos que aun no has validado
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500 flex-shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* Accesos rapidos */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onNavigateTab('borrowers')}
          className="p-4 rounded-2xl bg-ubii-card border border-ubii-border flex items-center gap-3 hover:border-ubii-cyan/40 transition text-left"
        >
          <div className="w-10 h-10 rounded-xl bg-ubii-cyan/15 flex items-center justify-center flex-shrink-0">
            <Users className="w-5 h-5 text-ubii-cyan" />
          </div>
          <div>
            <span className="text-sm font-bold text-white block">Prestatarios</span>
            <span className="text-[11px] text-slate-400">{staff.borrowers.length} en cartera</span>
          </div>
        </button>

        <button
          onClick={() => onNavigateTab('delinquency')}
          className="p-4 rounded-2xl bg-ubii-card border border-ubii-border flex items-center gap-3 hover:border-ubii-cyan/40 transition text-left"
        >
          <div className="w-10 h-10 rounded-xl bg-ubii-purple/15 flex items-center justify-center flex-shrink-0">
            <AlertTriangle className="w-5 h-5 text-ubii-purpleLight" />
          </div>
          <div>
            <span className="text-sm font-bold text-white block">Morosidad</span>
            <span className="text-[11px] text-slate-400">
              {staff.delinquency.length} cuota(s)
            </span>
          </div>
        </button>
      </div>

      {/* Rol del prestamista */}
      {staff.identity && (
        <div className="p-4 rounded-2xl bg-ubii-cardElevated/50 border border-white/5 text-[11px] text-slate-400">
          <span className="font-bold text-slate-300">Rol:</span>{' '}
          {staff.identity.role.toUpperCase()}
          {staff.identity.branch ? (
            <>
              {' · '}
              <span className="font-bold text-slate-300">Sucursal:</span>{' '}
              {staff.identity.branch.name}
            </>
          ) : null}
          {staff.identity.commissionRate > 0 && (
            <>
              {' · '}
              <span className="font-bold text-slate-300">Comision:</span>{' '}
              {(staff.identity.commissionRate * 100).toFixed(2)}%
            </>
          )}
        </div>
      )}
    </main>
  );
}
