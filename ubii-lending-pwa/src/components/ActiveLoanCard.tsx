import React from 'react';
import { Calendar, CheckCircle2, ChevronRight, ShieldAlert, Clock } from 'lucide-react';
import { ActiveLoan } from '../types';

interface ActiveLoanCardProps {
  loan: ActiveLoan | null;
  onPayNextInstallment: () => void;
  onViewLoanDetails: () => void;
}

export const ActiveLoanCard: React.FC<ActiveLoanCardProps> = ({
  loan,
  onPayNextInstallment,
  onViewLoanDetails,
}) => {
  if (!loan) {
    return (
      <div className="px-5 mt-5">
        <div className="w-full rounded-2xl p-5 bg-ubii-card border border-ubii-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400">
              <CheckCircle2 className="w-5 h-5 text-ubii-emerald" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Sin Deuda Activa</h3>
              <p className="text-xs text-slate-400">Tu línea de crédito está libre al 100%.</p>
            </div>
          </div>
          <button
            onClick={onViewLoanDetails}
            className="text-xs font-semibold text-ubii-cyan hover:underline flex items-center gap-0.5"
          >
            <span>Ver historial</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // Find next pending or due_soon installment
  const nextInstallment = loan.installments.find(i => i.status !== 'paid') || loan.installments[0];
  const paidCount = loan.installments.filter(i => i.status === 'paid').length;
  const isPendingReview = nextInstallment.status === 'pending_review';
  const isOverdue = nextInstallment.status === 'overdue';

  return (
    <div className="px-5 mt-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">Crédito en Curso</h2>
        <span className="text-xs text-slate-400">Ref: {loan.loanNumber}</span>
      </div>

      <div className="w-full rounded-3xl p-5 bg-ubii-card border border-ubii-border relative overflow-hidden">
        {/* Header with status pill */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <span className="text-[11px] text-slate-400 block font-medium">Saldo por Pagar</span>
            <div className="flex items-baseline gap-1">
              <span className="text-xl font-bold text-white">${loan.remainingAmount.toFixed(2)}</span>
              <span className="text-xs text-slate-400">de ${loan.totalDue.toFixed(2)}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-ubii-cardElevated border border-white/5">
            {isPendingReview ? (
              <span className="flex items-center gap-1.5 text-amber-400 font-bold">
                <Clock className="w-3.5 h-3.5 animate-pulse" /> En Verificación
              </span>
            ) : isOverdue ? (
              <span className="flex items-center gap-1 text-ubii-crimson">
                <ShieldAlert className="w-3.5 h-3.5" /> En Mora
              </span>
            ) : (
              <span className="flex items-center gap-1 text-ubii-emerald">
                <span className="w-2 h-2 rounded-full bg-ubii-emerald animate-pulse"></span>
                Al Día
              </span>
            )}
          </div>
        </div>

        {/* Next Installment Box */}
        <div className="p-3.5 rounded-2xl bg-ubii-cardElevated/80 border border-white/5 flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-800 flex items-center justify-center text-slate-300">
              {isPendingReview ? (
                <Clock className="w-4 h-4 text-amber-400" />
              ) : (
                <Calendar className="w-4 h-4 text-ubii-cyan" />
              )}
            </div>
            <div>
              <span className="text-xs font-semibold text-white block">
                Cuota {nextInstallment.number} de {nextInstallment.totalInstallments}
              </span>
              <span className="text-[11px] text-slate-400">
                {isPendingReview ? (
                  <span className="text-amber-300 font-medium inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Pago reportado en verificación
                  </span>
                ) : (
                  `Vence el ${nextInstallment.dueDate}`
                )}
              </span>
            </div>
          </div>
          <div className="text-right">
            <span className="text-sm font-extrabold text-white block">
              ${nextInstallment.amount.toFixed(2)}
            </span>
            <span className="text-[10px] text-ubii-cyan font-medium">
              +{25} Puntos al pagar hoy
            </span>
          </div>
        </div>

        {/* Progress Bar of Installments */}
        <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
          <span>Progreso: {paidCount} de {loan.installments.length} cuotas</span>
          <span>{Math.round((paidCount / loan.installments.length) * 100)}%</span>
        </div>
        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden mb-4">
          <div
            className="h-full rounded-full bg-gradient-to-r from-ubii-purple to-ubii-emerald transition-all duration-500"
            style={{ width: `${(paidCount / loan.installments.length) * 100}%` }}
          />
        </div>

        {/* Action Button */}
        <div className="flex gap-2">
          <button
            onClick={onPayNextInstallment}
            disabled={isPendingReview}
            className={`flex-1 py-3 rounded-2xl transition font-bold text-xs flex items-center justify-center gap-2 ${
              isPendingReview
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-not-allowed opacity-90'
                : 'bg-gradient-to-r from-ubii-purple to-ubii-purpleLight hover:from-ubii-purpleLight hover:to-ubii-purple active:scale-[0.98] text-white shadow-ubii-purple'
            }`}
          >
            {isPendingReview ? (
              <>
                <Clock className="w-4 h-4 text-amber-400" />
                <span>Pago en Verificación (${nextInstallment.amount.toFixed(2)})</span>
              </>
            ) : (
              <span>Pagar Cuota Ahora (${nextInstallment.amount.toFixed(2)})</span>
            )}
          </button>
          <button
            onClick={onViewLoanDetails}
            className="px-4 py-3 rounded-2xl bg-ubii-cardElevated hover:bg-slate-700 active:scale-95 transition text-xs font-semibold text-slate-300"
            title="Ver calendario completo"
          >
            Detalles
          </button>
        </div>
      </div>
    </div>
  );
};
