import React from 'react';
import { PlusCircle, Receipt, Send, QrCode, Calculator, Coins } from 'lucide-react';

interface QuickActionsProps {
  onRequestLoan: () => void;
  onPayInstallment: () => void;
  onOpenP2P: () => void;
  onOpenReceive: () => void;
  onOpenBinancePay: () => void;
  onOpenSimulator: () => void;
}

export const QuickActions: React.FC<QuickActionsProps> = ({
  onRequestLoan,
  onPayInstallment,
  onOpenP2P,
  onOpenReceive,
  onOpenBinancePay,
  onOpenSimulator,
}) => {
  const actions = [
    { id: 'request', label: 'Solicitar', icon: PlusCircle, onClick: onRequestLoan, tone: 'text-ubii-accent' },
    { id: 'pay', label: 'Pagar cuota', icon: Receipt, onClick: onPayInstallment, tone: 'text-ubii-accent' },
    { id: 'p2p', label: 'Enviar P2P', icon: Send, onClick: onOpenP2P, tone: 'text-ubii-accent' },
    { id: 'receive', label: 'Cobrar / QR', icon: QrCode, onClick: onOpenReceive, tone: 'text-ubii-accent' },
    // Binance Pay es un canal externo: se marca en ambar neutro, no como accion primaria.
    { id: 'binance', label: 'Binance Pay', icon: Coins, onClick: onOpenBinancePay, tone: 'text-ubii-warn' },
    { id: 'simulator', label: 'Simulador', icon: Calculator, onClick: onOpenSimulator, tone: 'text-ubii-accent' },
  ];

  return (
    <section aria-labelledby="quick-actions-title">
      <h2 id="quick-actions-title" className="text-h2 text-ubii-ink mb-3">
        Operaciones
      </h2>

      <div className="grid grid-cols-3 lg:grid-cols-6 gap-2">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.id}
              type="button"
              onClick={action.onClick}
              className="ubii-card min-h-[88px] p-3 flex flex-col items-center justify-center gap-2 text-center transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60 active:bg-ubii-inset"
            >
              <Icon className={`w-5 h-5 ${action.tone}`} strokeWidth={1.75} aria-hidden="true" />
              <span className="text-meta font-semibold text-ubii-ink leading-tight">{action.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
