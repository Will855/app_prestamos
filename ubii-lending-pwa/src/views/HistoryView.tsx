import React from 'react';
import { Transaction } from '../types';
import { ArrowDownLeft, ArrowUpRight, Trophy, Send } from 'lucide-react';

interface HistoryViewProps {
  transactions: Transaction[];
}

export function HistoryView({ transactions }: HistoryViewProps) {
  return (
    <main className="p-5 animate-fade-in space-y-4 pb-20">
      <div className="pt-2">
        <h1 className="text-xl font-extrabold text-white">Historial de Movimientos</h1>
        <p className="text-xs text-slate-400">Registro de desembolsos, cuotas y transferencias P2P</p>
      </div>

      <div className="space-y-2.5">
        {transactions.length === 0 ? (
          <div className="p-6 rounded-3xl bg-ubii-card border border-ubii-border text-center text-xs text-slate-400">
            No hay transacciones registradas todavía.
          </div>
        ) : (
          transactions.map((tx) => (
            <div
              key={tx.id}
              className="p-4 rounded-2xl bg-ubii-card border border-ubii-border flex items-center justify-between text-xs"
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                    tx.type === 'disbursement' || tx.type === 'transfer_received'
                      ? 'bg-ubii-emerald/20 text-ubii-emerald'
                      : tx.type === 'level_up'
                      ? 'bg-amber-500/20 text-amber-400'
                      : tx.type === 'transfer_sent'
                      ? 'bg-ubii-cyan/20 text-ubii-cyan'
                      : 'bg-ubii-purple/20 text-ubii-purpleLight'
                  }`}
                >
                  {tx.type === 'disbursement' || tx.type === 'transfer_received' ? (
                    <ArrowDownLeft className="w-5 h-5" />
                  ) : tx.type === 'level_up' ? (
                    <Trophy className="w-5 h-5" />
                  ) : tx.type === 'transfer_sent' ? (
                    <Send className="w-4 h-4" />
                  ) : (
                    <ArrowUpRight className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <span className="font-bold text-white block text-sm">{tx.title}</span>
                  <span className="text-[11px] text-slate-400">{tx.description}</span>
                  <span className="text-[10px] text-slate-500 block mt-0.5">{tx.date}</span>
                </div>
              </div>
              <div className="text-right">
                <span
                  className={`font-black text-sm block ${
                    tx.positive ? 'text-ubii-emerald' : 'text-slate-200'
                  }`}
                >
                  {tx.positive ? '+' : '-'}${Number(tx.amount).toFixed(2)}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </main>
  );
}
