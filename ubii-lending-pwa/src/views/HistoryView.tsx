import React from 'react';
import { Transaction } from '../types';
import { ArrowDownLeft, ArrowUpRight, Trophy, Send } from 'lucide-react';
import { formatUSD } from '../utils/format';

interface HistoryViewProps {
  transactions: Transaction[];
}

const txIcon = (tx: Transaction) => {
  if (tx.type === 'disbursement' || tx.type === 'transfer_received') {
    return <ArrowDownLeft className="w-5 h-5 text-ubii-ok" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (tx.type === 'level_up') {
    return <Trophy className="w-5 h-5 text-ubii-brass" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (tx.type === 'transfer_sent') {
    return <Send className="w-5 h-5 text-ubii-accent" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <ArrowUpRight className="w-5 h-5 text-ubii-ink" strokeWidth={1.75} aria-hidden="true" />;
};

export function HistoryView({ transactions }: HistoryViewProps) {
  return (
    <section className="px-4 md:px-0 py-4 md:py-6 space-y-4">
      <div>
        <h1 className="text-h1 text-ubii-ink">Historial de movimientos</h1>
        <p className="text-meta text-ubii-muted mt-1">Desembolsos, cuotas y transferencias P2P.</p>
      </div>

      {transactions.length === 0 ? (
        <div className="ubii-card p-6">
          <h2 className="text-h2 text-ubii-ink">Todavía no hay movimientos</h2>
          <p className="text-body text-ubii-muted mt-1">
            Aquí aparecerán tus desembolsos, pagos de cuota y transferencias en cuanto se registren.
          </p>
        </div>
      ) : (
        <ul className="ubii-card divide-y divide-ubii-border">
          {transactions.map((tx) => (
            <li key={tx.id} className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-9 h-9 rounded-sm bg-ubii-inset flex items-center justify-center shrink-0">
                  {txIcon(tx)}
                </span>
                <div className="min-w-0">
                  <p className="text-body font-semibold text-ubii-ink">{tx.title}</p>
                  <p className="text-meta text-ubii-muted">{tx.description}</p>
                  <p className="text-meta text-ubii-muted mt-0.5">{tx.date}</p>
                </div>
              </div>
              <p
                className={`text-body font-semibold ubii-num shrink-0 ${tx.positive ? 'text-ubii-ok' : 'text-ubii-ink'}`}
              >
                {tx.positive ? '+' : '-'}
                {formatUSD(tx.amount)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
