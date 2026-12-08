import React from 'react';
import { ActiveLoanCard } from '../components/ActiveLoanCard';
import { ActiveLoan, Installment } from '../types';
import { CheckCircle2, Clock, ShieldAlert, CalendarClock } from 'lucide-react';
import { formatUSD } from '../utils/format';

interface LoansViewProps {
  activeLoan: ActiveLoan | null;
  onPayNextInstallment: () => void;
  /** Accion del estado vacio: abrir el simulador para solicitar un desembolso. */
  onRequestLoan?: () => void;
}

const statusBadge = (status: Installment['status']) => {
  switch (status) {
    case 'paid':
      return (
        <span className="ubii-badge-ok">
          <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          Pagada
        </span>
      );
    case 'pending_review':
      return (
        <span className="ubii-badge-warn">
          <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          En verificación
        </span>
      );
    case 'due_soon':
      return (
        <span className="ubii-badge-warn">
          <CalendarClock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          Vence pronto
        </span>
      );
    case 'overdue':
      return (
        <span className="ubii-badge-danger">
          <ShieldAlert className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
          En mora
        </span>
      );
    default:
      return <span className="ubii-badge-neutral">Pendiente</span>;
  }
};

export function LoansView({ activeLoan, onPayNextInstallment, onRequestLoan }: LoansViewProps) {
  return (
    <section className="px-4 md:px-0 py-4 md:py-6 space-y-6">
      <div>
        <h1 className="text-h1 text-ubii-ink">Mis créditos</h1>
        <p className="text-meta text-ubii-muted mt-1">Amortización y calendario de cuotas.</p>
      </div>

      {activeLoan ? (
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5 min-w-0">
            <ActiveLoanCard loan={activeLoan} onPayNextInstallment={onPayNextInstallment} />
          </div>

          <div className="ubii-card overflow-x-auto overflow-y-hidden lg:col-span-7 min-w-0">
            <h2 className="text-h2 text-ubii-ink px-4 py-3 border-b border-ubii-border">Cronograma de pagos</h2>
            <table className="w-full text-meta">
              <caption className="sr-only">
                Cuotas del crédito {activeLoan.loanNumber}: número, vencimiento, monto y estado
              </caption>
              <thead>
                <tr className="border-b border-ubii-border text-ubii-muted text-left">
                  <th scope="col" className="py-2.5 pl-4 pr-2 font-semibold">
                    #
                  </th>
                  <th scope="col" className="py-2.5 px-2 font-semibold">
                    Vence
                  </th>
                  <th scope="col" className="py-2.5 px-2 font-semibold text-right">
                    Monto
                  </th>
                  <th scope="col" className="py-2.5 pl-2 pr-4 font-semibold text-right">
                    Estado
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ubii-border">
                {activeLoan.installments.map((inst) => (
                  <tr key={inst.id}>
                    <td className="py-3 pl-4 pr-2 ubii-num font-semibold text-ubii-ink">{inst.number}</td>
                    <td className="py-3 px-2 text-ubii-ink">{inst.dueDate}</td>
                    <td className="py-3 px-2 text-right ubii-num font-semibold text-ubii-ink whitespace-nowrap">
                      {formatUSD(inst.amount)}
                    </td>
                    <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">{statusBadge(inst.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="ubii-card p-6">
          <h2 className="text-h2 text-ubii-ink">No tienes créditos activos</h2>
          <p className="text-body text-ubii-muted mt-1">
            Cuando solicites un desembolso, aquí verás su saldo y el calendario de cuotas.
          </p>
          {onRequestLoan && (
            <button type="button" onClick={onRequestLoan} className="ubii-btn-primary mt-4">
              Solicitar desembolso
            </button>
          )}
        </div>
      )}
    </section>
  );
}
