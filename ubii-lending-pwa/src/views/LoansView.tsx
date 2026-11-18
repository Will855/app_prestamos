import React from 'react';
import { ActiveLoanCard } from '../components/ActiveLoanCard';
import { ActiveLoan } from '../types';
import { CheckCircle2, Clock } from 'lucide-react';

interface LoansViewProps {
  activeLoan: ActiveLoan | null;
  onPayNextInstallment: () => void;
}

export function LoansView({ activeLoan, onPayNextInstallment }: LoansViewProps) {
  return (
    <main className="p-5 animate-fade-in space-y-5 pb-20">
      <div className="pt-2">
        <h1 className="text-xl font-extrabold text-white">Mis Créditos</h1>
        <p className="text-xs text-slate-400">Gestión de amortización y calendario de cuotas</p>
      </div>

      <ActiveLoanCard
        loan={activeLoan}
        onPayNextInstallment={onPayNextInstallment}
        onViewLoanDetails={() => {}}
      />

      {/* Installment Schedule Table */}
      {activeLoan && (
        <div className="p-5 rounded-3xl bg-ubii-card border border-ubii-border space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Cronograma de Pagos
          </h3>

          <div className="space-y-2">
            {activeLoan.installments.map((inst) => {
              const isPaid = inst.status === 'paid';
              const isPendingReview = inst.status === 'pending_review';
              const isDueSoon = inst.status === 'due_soon';
              const isOverdue = inst.status === 'overdue';

              return (
                <div
                  key={inst.id}
                  className={`p-3 rounded-2xl bg-ubii-cardElevated border transition flex items-center justify-between text-xs ${
                    isPendingReview
                      ? 'border-amber-500/30 bg-amber-500/5'
                      : 'border-white/5'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs ${
                        isPaid
                          ? 'bg-ubii-emerald/20 text-ubii-emerald'
                          : isPendingReview
                          ? 'bg-amber-500/20 text-amber-400'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {isPaid ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : isPendingReview ? (
                        <Clock className="w-4 h-4 text-amber-400" />
                      ) : (
                        inst.number
                      )}
                    </div>
                    <div>
                      <span className="font-semibold text-white block">Cuota #{inst.number}</span>
                      <span className="text-[11px] text-slate-400">Vence: {inst.dueDate}</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-white block">${Number(inst.amount).toFixed(2)}</span>
                    <span
                      className={`text-[10px] font-semibold uppercase inline-flex items-center gap-1 ${
                        isPaid
                          ? 'text-ubii-emerald'
                          : isPendingReview
                          ? 'text-amber-400 font-bold'
                          : isDueSoon
                          ? 'text-amber-400'
                          : isOverdue
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {isPendingReview && <Clock className="w-3 h-3 text-amber-400 animate-pulse" />}
                      {isPaid
                        ? 'Pagada'
                        : isPendingReview
                        ? 'En Verificación'
                        : isDueSoon
                        ? 'Vence Pronto'
                        : isOverdue
                        ? 'En Mora'
                        : 'Pendiente'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </main>
  );
}
