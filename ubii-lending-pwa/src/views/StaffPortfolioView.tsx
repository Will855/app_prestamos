import React, { useState, useCallback, useMemo } from 'react';
import {
  Search,
  RefreshCw,
  ChevronRight,
  CalendarClock,
  Banknote,
  UserRound,
  Filter,
} from 'lucide-react';
import { useUbiiStaff } from '../hooks/useUbiiStaff';
import type { StaffLoan, DelinquencyItem } from '../services/staffService';

interface StaffPortfolioViewProps {
  onToast?: (msg: string) => void;
  onOpenBorrower?: (profileId: string) => void;
  onOpenCollection?: (item: StaffLoan) => void;
}

type TabKey = 'loans' | 'delinquency';

const fmt = (n: number | string | undefined | null): string =>
  `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const daysLabel = (days: number): string => {
  if (days <= 0) return 'Vence hoy';
  if (days === 1) return '1 dia de atraso';
  if (days < 30) return `${days} dias de atraso`;
  const months = Math.floor(days / 30);
  return `${months} mes(es) de atraso`;
};

/**
 * Hoja de cobro del prestamista.
 *
 * Es la unidad de trabajo real en campo: una fila por credito, con su
 * proxima cuota vencida, y un acceso directo a registrar el pago. El
 * concepto viene del modelo de Mifos (Collection Sheet) y es lo que
 * diferencia a un'app de prestatario de una de prestamista.
 */
export function StaffPortfolioView({
  onToast,
  onOpenBorrower,
  onOpenCollection,
}: StaffPortfolioViewProps) {
  const staff = useUbiiStaff({ onToast });
  const [tab, setTab] = useState<TabKey>('loans');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'overdue' | 'paid'>('all');

  const filteredLoans = useMemo(() => {
    const term = search.trim().toLowerCase();
    return staff.loans.filter((loan) => {
      if (statusFilter !== 'all' && loan.status !== statusFilter) return false;
      if (!term) return true;
      return [loan.full_name, loan.loan_number, loan.cedula_number, loan.phone].some((f) =>
        String(f || '').toLowerCase().includes(term)
      );
    });
  }, [staff.loans, search, statusFilter]);

  const filteredDelinquency = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return staff.delinquency;
    return staff.delinquency.filter((item) =>
      [item.full_name, item.loan_number, item.cedula_number, item.phone].some((f) =>
        String(f || '').toLowerCase().includes(term)
      )
    );
  }, [staff.delinquency, search]);

  const handleRefresh = useCallback(() => {
    void staff.refreshAll();
  }, [staff]);

  return (
    <main className="p-5 animate-fade-in space-y-4 pb-20">
      <div className="pt-2 flex items-start justify-between">
        <div>
          <h1 className="text-xl font-extrabold text-white">Hoja de Cobro</h1>
          <p className="text-xs text-slate-400">Creditos a cobrar y morosidad</p>
        </div>
        <button
          onClick={handleRefresh}
          className="p-2.5 rounded-xl bg-ubii-card border border-ubii-border text-slate-400 hover:text-white transition"
          title="Actualizar"
        >
          <RefreshCw className={`w-4 h-4 ${staff.isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Buscador */}
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
          <Search className="w-4 h-4" />
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre, cedula o telefono"
          className="w-full bg-ubii-card border border-ubii-border rounded-2xl pl-10 pr-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-ubii-cyan/50"
        />
      </div>

      {/* Pestanas */}
      <div className="flex gap-2 text-xs font-bold">
        <button
          onClick={() => setTab('loans')}
          className={`flex-1 py-2.5 rounded-2xl flex items-center justify-center gap-2 transition ${
            tab === 'loans'
              ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
              : 'bg-ubii-cardElevated text-slate-400'
          }`}
        >
          <Banknote className="w-4 h-4" />
          <span>Creditos</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              tab === 'loans' ? 'bg-black text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            {filteredLoans.length}
          </span>
        </button>
        <button
          onClick={() => setTab('delinquency')}
          className={`flex-1 py-2.5 rounded-2xl flex items-center justify-center gap-2 transition ${
            tab === 'delinquency'
              ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
              : 'bg-ubii-cardElevated text-slate-400'
          }`}
        >
          <CalendarClock className="w-4 h-4" />
          <span>Mora</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              tab === 'delinquency' ? 'bg-black text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            {filteredDelinquency.length}
          </span>
        </button>
      </div>

      {/* Filtro de estado (solo en la pestana de creditos) */}
      {tab === 'loans' && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <Filter className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
          {(['all', 'active', 'overdue', 'paid'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition flex-shrink-0 ${
                statusFilter === s
                  ? 'bg-ubii-cyan/15 border-ubii-cyan/40 text-ubii-cyan'
                  : 'bg-ubii-card border-ubii-border text-slate-400'
              }`}
            >
              {s === 'all'
                ? 'Todos'
                : s === 'active'
                ? 'Activos'
                : s === 'overdue'
                ? 'En mora'
                : 'Pagados'}
            </button>
          ))}
        </div>
      )}

      {/* Lista */}
      {tab === 'loans' ? (
        <div className="space-y-2.5">
          {filteredLoans.length === 0 ? (
            <EmptyState
              title="Sin creditos"
              message={
                search
                  ? 'Ningun credito coincide con tu busqueda.'
                  : 'No tienes creditos en cartera todavia.'
              }
            />
          ) : (
            filteredLoans.map((loan) => (
              <LoanRow
                key={loan.id}
                loan={loan}
                onOpenBorrower={onOpenBorrower}
                onOpenCollection={onOpenCollection}
              />
            ))
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredDelinquency.length === 0 ? (
            <EmptyState
              title="Sin morosidad"
              message="No hay cuotas vencidas en tu cartera. Buen trabajo."
            />
          ) : (
            filteredDelinquency.map((item) => (
              <DelinquencyRow
                key={item.installment_id}
                item={item}
                onOpenBorrower={onOpenBorrower}
              />
            ))
          )}
        </div>
      )}
    </main>
  );
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="p-8 rounded-3xl bg-ubii-card border border-ubii-border text-center space-y-2">
      <p className="text-sm font-bold text-white">{title}</p>
      <p className="text-xs text-slate-400">{message}</p>
    </div>
  );
}

function LoanRow({
  loan,
  onOpenBorrower,
  onOpenCollection,
}: {
  loan: StaffLoan;
  onOpenBorrower?: (profileId: string) => void;
  onOpenCollection?: (loan: StaffLoan) => void;
}) {
  const isOverdue = loan.next_status === 'overdue' || loan.overdue_count > 0;
  const canCollect = !!loan.next_installment_id && loan.next_status !== 'paid';

  return (
    <div className="p-4 rounded-2xl bg-ubii-card border border-ubii-border hover:border-ubii-cyan/30 transition">
      <button
        onClick={() => onOpenBorrower?.(loan.profile_id)}
        className="w-full text-left flex items-start justify-between gap-3"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <UserRound className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
            <span className="font-bold text-white text-sm truncate">{loan.full_name}</span>
          </div>
          <span className="text-[11px] text-slate-400 block mt-0.5">
            {loan.loan_number} · {loan.cedula_type}-{loan.cedula_number}
          </span>
        </div>
        <ChevronRight className="w-4 h-4 text-slate-500 flex-shrink-0 mt-1" />
      </button>

      <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-white/5 text-[11px]">
        <div>
          <span className="text-slate-500 block text-[10px] uppercase">Colocado</span>
          <span className="font-bold text-white">{fmt(loan.amount)}</span>
        </div>
        <div>
          <span className="text-slate-500 block text-[10px] uppercase">Saldo</span>
          <span className="font-bold text-white">{fmt(loan.remaining_amount)}</span>
        </div>
        <div>
          <span className="text-slate-500 block text-[10px] uppercase">Cuota</span>
          <span className="font-bold text-white">
            {loan.next_installment_number ? `#${loan.next_installment_number}` : '-'}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 mt-3">
        <div className="flex items-center gap-1.5 min-w-0">
          {isOverdue ? (
            <span className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-400 text-[10px] font-bold border border-rose-500/30">
              {loan.overdue_count} en mora
            </span>
          ) : loan.status === 'paid' ? (
            <span className="px-2 py-1 rounded-lg bg-ubii-emerald/15 text-ubii-emerald text-[10px] font-bold border border-ubii-emerald/30">
              Pagado
            </span>
          ) : loan.next_due_date ? (
            <span className="text-[10px] text-slate-400 truncate">
              Vence {new Date(loan.next_due_date).toLocaleDateString('es-VE')}
            </span>
          ) : null}
        </div>

        {canCollect && onOpenCollection && (
          <button
            onClick={() => onOpenCollection(loan)}
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black text-[11px] font-black hover:opacity-95 transition flex-shrink-0"
          >
            Cobrar {fmt(loan.next_amount)}
          </button>
        )}
      </div>
    </div>
  );
}

function DelinquencyRow({
  item,
  onOpenBorrower,
}: {
  item: DelinquencyItem;
  onOpenBorrower?: (profileId: string) => void;
}) {
  const isCritical = item.days_overdue > 30;

  return (
    <button
      onClick={() => onOpenBorrower?.(item.profile_id)}
      className={`w-full p-4 rounded-2xl border text-left transition ${
        isCritical
          ? 'bg-rose-500/10 border-rose-500/30 hover:bg-rose-500/15'
          : 'bg-ubii-card border-ubii-border hover:border-ubii-cyan/30'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className="font-bold text-white text-sm block truncate">{item.full_name}</span>
          <span className="text-[11px] text-slate-400 block mt-0.5">
            {item.loan_number} · Cuota #{item.installment_number} de{' '}
            {item.total_installments}
          </span>
          <span className="text-[11px] text-slate-400 block">
            {item.cedula_type}-{item.cedula_number} · {item.phone}
          </span>
        </div>
        <div className="text-right flex-shrink-0">
          <span className="font-black text-white text-base block">{fmt(item.amount)}</span>
          <span
            className={`text-[10px] font-bold uppercase ${
              isCritical ? 'text-rose-400' : 'text-amber-400'
            }`}
          >
            {daysLabel(item.days_overdue)}
          </span>
        </div>
      </div>
    </button>
  );
}
