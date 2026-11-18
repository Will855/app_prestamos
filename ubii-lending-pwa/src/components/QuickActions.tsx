import React from 'react';
import { PlusCircle, CreditCard, Send, QrCode, Calculator, Coins } from 'lucide-react';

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
    {
      id: 'request',
      label: 'Pedir Préstamo',
      icon: PlusCircle,
      onClick: onRequestLoan,
      bg: 'bg-ubii-purple/20 text-ubii-purpleLight border-ubii-purple/30',
      badge: '1 Clic',
    },
    {
      id: 'pay',
      label: 'Pagar Cuota',
      icon: CreditCard,
      onClick: onPayInstallment,
      bg: 'bg-ubii-emerald/20 text-ubii-emerald border-ubii-emerald/30',
      badge: null,
    },
    {
      id: 'p2p',
      label: 'Transferir P2P',
      icon: Send,
      onClick: onOpenP2P,
      bg: 'bg-ubii-cyan/20 text-ubii-cyan border-ubii-cyan/30',
      badge: 'Cero Fee',
    },
    {
      id: 'receive',
      label: 'Cobrar / QR',
      icon: QrCode,
      onClick: onOpenReceive,
      bg: 'bg-teal-500/20 text-teal-300 border-teal-500/30',
      badge: null,
    },
    {
      id: 'binance',
      label: 'Binance Pay',
      icon: Coins,
      onClick: onOpenBinancePay,
      bg: 'bg-[#F3BA2F]/20 text-[#F3BA2F] border-[#F3BA2F]/30',
      badge: 'USDT',
    },
    {
      id: 'simulator',
      label: 'Simulador',
      icon: Calculator,
      onClick: onOpenSimulator,
      bg: 'bg-slate-800 text-slate-300 border-slate-700',
      badge: null,
    },
  ];

  return (
    <div className="px-5 mt-4">
      <div className="flex items-center justify-between mb-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">Servicios y Operaciones</h2>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {actions.map((act) => {
          const Icon = act.icon;
          return (
            <button
              key={act.id}
              onClick={act.onClick}
              className="flex flex-col items-center justify-center p-2.5 rounded-2xl bg-ubii-card border border-ubii-border hover:border-slate-600 active:scale-95 transition-all text-center group"
            >
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center mb-1.5 border ${act.bg} group-hover:scale-105 transition-transform relative`}
              >
                <Icon className="w-5 h-5" />
                {act.badge && (
                  <span className="absolute -top-1.5 -right-1 px-1.5 py-0.2 bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-[7.5px] rounded-full uppercase tracking-tighter shadow-sm">
                    {act.badge}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-semibold text-slate-200 leading-tight">
                {act.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
