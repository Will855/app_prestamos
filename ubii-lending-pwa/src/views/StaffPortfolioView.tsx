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
import { formatDate, formatUSD } from '../utils/format';

interface StaffPortfolioViewProps {
  onToast?: (msg: string) => void;
  onOpenBorrower?: (profileId: string) => void;
  onOpenCollection?: (item: StaffLoan) => void;
}

type TabKey = 'loans' | 'delinquency';

const fmt = formatUSD;

const daysLabel = (days: number): string => {
  if (days <= 0) return 'Vence hoy';
  if (days === 1) return '1 día de atraso';
  if (days < 30) return `${days} días de atraso`;
  const months = Math.floor(days / 30);
  return months === 1 ? '1 mes de atraso' : `${months} meses de atraso`;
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
    <section className="px-4 md:px-0 py-4 md:py-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-ubii-ink">Hoja de cobro</h1>
          <p className="text-meta text-ubii-muted mt-1">Créditos por cobrar y morosidad.</p>
        </div>
        <button type="button" onClick={handleRefresh} className="ubii-icon-btn" aria-label="Actualizar hoja de cobro">
          <RefreshCw className={`w-5 h-5 ${staff.isLoading ? 'animate-spin' : ''}`} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      {/* Buscador */}
      <div className="relative">
        <label htmlFor="portfolio-search" className="sr-only">
          Buscar por nombre, cédula o teléfono
        </label>
        <Search className="w-5 h-5 text-ubii-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={1.75} aria-hidden="true" />
        <input
          id="portfolio-search"
          type="search"
          autoComplete="off"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre, cédula o teléfono"
          className="ubii-input pl-10"
        />
      </div>

      {/* Pestanas */}
      <div role="tablist" aria-label="Vista de la cartera" className="flex gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'loans'}
          onClick={() => setTab('loans')}
          className={`flex-1 min-h-[44px] px-3 rounded-md border flex items-center justify-center gap-2 text-body transition-colors duration-150 ease-ubii ${
            tab === 'loans'
              ? 'bg-ubii-accent border-ubii-accent text-white font-semibold'
              : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
          }`}
        >
          <Banknote className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          <span>Créditos</span>
          <span
            className={`ubii-num px-1.5 py-0.5 rounded-sm text-meta font-semibold ${
              tab === 'loans' ? 'bg-white text-ubii-accent' : 'bg-ubii-inset text-ubii-ink'
            }`}
          >
            {filteredLoans.length}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'delinquency'}
          onClick={() => setTab('delinquency')}
          className={`flex-1 min-h-[44px] px-3 rounded-md border flex items-center justify-center gap-2 text-body transition-colors duration-150 ease-ubii ${
            tab === 'delinquency'
              ? 'bg-ubii-accent border-ubii-accent text-white font-semibold'
              : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
          }`}
        >
          <CalendarClock className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          <span>Mora</span>
          <span
            className={`ubii-num px-1.5 py-0.5 rounded-sm text-meta font-semibold ${
              tab === 'delinquency' ? 'bg-white text-ubii-accent' : 'bg-ubii-inset text-ubii-ink'
            }`}
          >
            {filteredDelinquency.length}
          </span>
        </button>
      </div>

      {/* Filtro de estado (solo en la pestana de creditos) */}
      {tab === 'loans' && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <Filter className="w-4 h-4 text-ubii-muted shrink-0" strokeWidth={1.75} aria-hidden="true" />
          {(['all', 'active', 'overdue', 'paid'] as const).map((s) => {
            const selected = statusFilter === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                aria-pressed={selected}
                className={`min-h-[36px] px-3 rounded-sm border text-meta font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 ease-ubii ${
                  selected
                    ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                    : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                }`}
              >
                {s === 'all' ? 'Todos' : s === 'active' ? 'Activos' : s === 'overdue' ? 'En mora' : 'Pagados'}
              </button>
            );
          })}
        </div>
      )}

      {/* Lista */}
      {tab === 'loans' ? (
        filteredLoans.length === 0 ? (
          <EmptyState
            title="Sin créditos"
            message={search ? 'Ningún crédito coincide con tu búsqueda.' : 'No tienes créditos en cartera todavía.'}
          />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {filteredLoans.map((loan) => (
              <li key={loan.id} className="min-w-0">
                <LoanRow loan={loan} onOpenBorrower={onOpenBorrower} onOpenCollection={onOpenCollection} />
              </li>
            ))}
          </ul>
        )
      ) : filteredDelinquency.length === 0 ? (
        <EmptyState title="Sin morosidad" message="No hay cuotas vencidas en tu cartera." />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {filteredDelinquency.map((item) => (
            <li key={item.installment_id} className="min-w-0">
              <DelinquencyRow item={item} onOpenBorrower={onOpenBorrower} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="ubii-card p-8 text-center">
      <p className="text-h2 text-ubii-ink">{title}</p>
      <p className="text-meta text-ubii-muted mt-1">{message}</p>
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
    <div className="ubii-card h-full p-4 flex flex-col">
      <button
        type="button"
        onClick={() => onOpenBorrower?.(loan.profile_id)}
        className="w-full text-left flex items-start justify-between gap-3 rounded-sm"
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <UserRound className="w-4 h-4 text-ubii-muted shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="text-body font-semibold text-ubii-ink truncate">{loan.full_name}</span>
          </span>
          <span className="block text-meta text-ubii-muted mt-0.5">
            <span className="ubii-code">{loan.loan_number}</span> · {loan.cedula_type}-{loan.cedula_number}
          </span>
        </span>
        <ChevronRight className="w-5 h-5 text-ubii-muted shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
      </button>

      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3 pt-3 border-t border-ubii-border text-meta">
        <div>
          <dt className="text-ubii-muted">Colocado</dt>
          <dd className="ubii-num font-semibold text-ubii-ink mt-0.5">{fmt(loan.amount)}</dd>
        </div>
        <div>
          <dt className="text-ubii-muted">Saldo</dt>
          <dd className="ubii-num font-semibold text-ubii-ink mt-0.5">{fmt(loan.remaining_amount)}</dd>
        </div>
        <div>
          <dt className="text-ubii-muted">Cuota</dt>
          <dd className="ubii-num font-semibold text-ubii-ink mt-0.5">
            {loan.next_installment_number ? `#${loan.next_installment_number}` : '—'}
          </dd>
        </div>
      </dl>

      <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-ubii-border">
        <div className="min-w-0">
          {isOverdue ? (
            <span className="ubii-badge-danger">{loan.overdue_count} en mora</span>
          ) : loan.status === 'paid' ? (
            <span className="ubii-badge-ok">Pagado</span>
          ) : loan.next_due_date ? (
            <span className="text-meta text-ubii-muted">Vence {formatDate(loan.next_due_date)}</span>
          ) : null}
        </div>

        {canCollect && onOpenCollection && (
          <button type="button" onClick={() => onOpenCollection(loan)} className="ubii-btn-primary shrink-0">
            <span className="ubii-num">Cobrar {fmt(loan.next_amount)}</span>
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
      type="button"
      onClick={() => onOpenBorrower?.(item.profile_id)}
      className={`w-full h-full p-4 rounded-md border text-left transition-colors duration-150 ease-ubii ${
        isCritical
          ? 'bg-ubii-danger-bg border-ubii-danger/30 hover:bg-ubii-danger-bg/70'
          : 'bg-ubii-surface border-ubii-border hover:bg-ubii-inset/60'
      }`}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-ubii-ink truncate">{item.full_name}</span>
          <span className="block text-meta text-ubii-muted mt-0.5">
            <span className="ubii-code">{item.loan_number}</span> · Cuota {item.installment_number} de{' '}
            {item.total_installments}
          </span>
          <span className="block text-meta text-ubii-muted">
            {item.cedula_type}-{item.cedula_number} · {item.phone}
          </span>
        </span>
        <span className="text-right shrink-0">
          <span className="block text-h2 ubii-num text-ubii-ink">{fmt(item.amount)}</span>
          <span className={`block text-meta font-semibold ${isCritical ? 'text-ubii-danger' : 'text-ubii-warn'}`}>
            {daysLabel(item.days_overdue)}
          </span>
        </span>
      </span>
    </button>
  );
}
