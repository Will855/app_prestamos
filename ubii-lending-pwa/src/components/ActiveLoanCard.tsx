import React from 'react';
import { Calendar, CheckCircle2, ChevronRight, ShieldAlert, Clock } from 'lucide-react';
import { ActiveLoan } from '../types';
import { formatUSD } from '../utils/format';

interface ActiveLoanCardProps {
  loan: ActiveLoan | null;
  onPayNextInstallment: () => void;
  /** Si no se pasa, la accion "Ver detalles" no se dibuja (la vista ya es el detalle). */
  onViewLoanDetails?: () => void;
}

export const ActiveLoanCard: React.FC<ActiveLoanCardProps> = ({
  loan,
  onPayNextInstallment,
  onViewLoanDetails,
}) => {
  if (!loan) {
    return (
      <section aria-labelledby="active-loan-title" className="ubii-card p-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-ubii-ok shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          <div className="min-w-0">
            <h2 id="active-loan-title" className="text-h2 text-ubii-ink">
              Sin deuda activa
            </h2>
            <p className="text-meta text-ubii-muted mt-0.5">Tu línea de crédito está libre.</p>
          </div>
        </div>
        {onViewLoanDetails && (
          <button type="button" onClick={onViewLoanDetails} className="ubii-btn-ghost mt-3 -ml-3">
            <span>Ver historial</span>
            <ChevronRight className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </section>
    );
  }

  // Find next pending or due_soon installment
  const nextInstallment = loan.installments.find((i) => i.status !== 'paid') || loan.installments[0];
  const paidCount = loan.installments.filter((i) => i.status === 'paid').length;
  const isPendingReview = nextInstallment.status === 'pending_review';
  const isOverdue = nextInstallment.status === 'overdue';
  const progressPercent = Math.round((paidCount / loan.installments.length) * 100);

  return (
    <section aria-labelledby="active-loan-title" className="ubii-card divide-y divide-ubii-border">
      {/* Banda 1: saldo y estado */}
      <div className="p-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="active-loan-title" className="text-meta text-ubii-muted">
            Saldo por pagar
          </h2>
          <p className="text-h1 ubii-num text-ubii-ink mt-0.5">{formatUSD(loan.remainingAmount)}</p>
          <p className="text-meta ubii-num text-ubii-muted">
            de {formatUSD(loan.totalDue)} · <span className="ubii-code">{loan.loanNumber}</span>
          </p>
        </div>

        {isPendingReview ? (
          <span className="ubii-badge-warn shrink-0">
            <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            En verificación
          </span>
        ) : isOverdue ? (
          <span className="ubii-badge-danger shrink-0">
            <ShieldAlert className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            En mora
          </span>
        ) : (
          <span className="ubii-badge-ok shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
            Al día
          </span>
        )}
      </div>

      {/* Banda 2: proxima cuota */}
      <div className="p-4">
        <div className="ubii-inset-box p-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            {isPendingReview ? (
              <Clock className="w-5 h-5 text-ubii-warn shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Calendar className="w-5 h-5 text-ubii-accent shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="text-body font-semibold text-ubii-ink">
                Cuota {nextInstallment.number} de {nextInstallment.totalInstallments}
              </p>
              <p className="text-meta text-ubii-muted">
                {isPendingReview ? 'Pago reportado en verificación' : `Vence el ${nextInstallment.dueDate}`}
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <p className="text-body font-semibold ubii-num text-ubii-ink">{formatUSD(nextInstallment.amount)}</p>
            <p className="text-meta ubii-num text-ubii-muted">+25 puntos al pagar</p>
          </div>
        </div>
      </div>

      {/* Banda 3: avance y acciones */}
      <div className="p-4">
        <div className="flex items-center justify-between text-meta text-ubii-muted">
          <span>
            <span className="ubii-num font-semibold text-ubii-ink">{paidCount}</span> de{' '}
            <span className="ubii-num">{loan.installments.length}</span> cuotas pagadas
          </span>
          <span className="ubii-num">{progressPercent}%</span>
        </div>
        <div
          role="progressbar"
          aria-label="Cuotas pagadas"
          aria-valuenow={paidCount}
          aria-valuemin={0}
          aria-valuemax={loan.installments.length}
          className="mt-2 h-1.5 rounded-full bg-ubii-inset overflow-hidden"
        >
          <div className="h-full bg-ubii-accent" style={{ width: `${progressPercent}%` }} />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onPayNextInstallment}
            disabled={isPendingReview}
            className="ubii-btn-primary flex-1"
          >
            {isPendingReview ? (
              <>
                <Clock className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Pago en verificación</span>
              </>
            ) : (
              <span className="ubii-num">Pagar cuota · {formatUSD(nextInstallment.amount)}</span>
            )}
          </button>
          {onViewLoanDetails && (
            <button type="button" onClick={onViewLoanDetails} className="ubii-btn-secondary">
              Ver detalles
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
