import React, { useState } from 'react';
import { Eye, EyeOff, Wifi, Zap, ShieldCheck } from 'lucide-react';
import { UserCreditProfile } from '../types';

interface HeroCreditCardProps {
  user: UserCreditProfile;
  onRequestLoan: () => void;
  currencyMode?: 'USD' | 'VES';
  bcvRate?: number;
}

export const HeroCreditCard: React.FC<HeroCreditCardProps> = ({
  user,
  onRequestLoan,
  currencyMode = 'USD',
  bcvRate = 896.12,
}) => {
  const [showBalance, setShowBalance] = useState(true);

  const cardGradientClass =
    user.tier === 'platino'
      ? 'ubii-card-platinum shadow-lg shadow-cyan-950/40 border-ubii-cyan/40'
      : user.tier === 'oro'
      ? 'ubii-card-gold shadow-lg shadow-amber-900/30 border-amber-400/30'
      : user.tier === 'plata'
      ? 'ubii-card-silver shadow-lg shadow-slate-900/30 border-slate-400/30'
      : 'ubii-card-gradient shadow-ubii-card border-white/10';

  const availableVES = user.availableLimit * bcvRate;
  const totalVES = user.totalLimit * bcvRate;

  return (
    <div className="px-5 mt-2">
      <div className={`w-full rounded-3xl p-6 text-white ${cardGradientClass} transition-all duration-300 relative border border-white/10`}>
        {/* Top Header of Card */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-white/10 backdrop-blur-md flex items-center justify-center border border-white/20">
              <Zap className="w-4 h-4 text-ubii-cyan fill-ubii-cyan" />
            </div>
            <div>
              <span className="text-[11px] font-bold tracking-wider uppercase opacity-90 block">Ubii Crédito</span>
              <span className="text-[9px] text-white/70 tracking-widest uppercase">{user.tier.toUpperCase()} MEMBER</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Wifi className="w-5 h-5 text-white/70 rotate-90" />
            <button
              onClick={() => setShowBalance(!showBalance)}
              className="text-white/80 hover:text-white transition p-1"
              aria-label="Alternar visibilidad del saldo"
            >
              {showBalance ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Central Balance */}
        <div className="mb-5">
          <span className="text-xs text-white/80 font-medium block mb-1">
            Límite Disponible para Retiro
          </span>

          {currencyMode === 'USD' ? (
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-xl font-bold text-ubii-cyan">$</span>
                <span className="text-3xl sm:text-4xl font-extrabold tracking-tight">
                  {showBalance ? user.availableLimit.toFixed(2) : '••••••'}
                </span>
                <span className="text-xs text-white/70 font-semibold ml-1">USD</span>
              </div>
              <div className="text-[11px] text-white/80 font-medium mt-0.5">
                {showBalance ? `≈ Bs. ${availableVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Tasa BCV)` : '••••••'}
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-lg font-bold text-emerald-300">Bs.</span>
                <span className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                  {showBalance ? availableVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '••••••'}
                </span>
              </div>
              <div className="text-[11px] text-white/80 font-medium mt-0.5">
                {showBalance ? `Equivalente a $${user.availableLimit.toFixed(2)} USD` : '••••••'}
              </div>
            </div>
          )}

          <div className="mt-2 flex items-center gap-2 text-xs text-white/70 flex-wrap">
            <span>
              Cupo Total: {currencyMode === 'USD' ? `$${user.totalLimit.toFixed(2)}` : `Bs. ${totalVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
            <span>•</span>
            <span>
              Billetera P2P: {currencyMode === 'USD'
                ? `$${(user.walletBalance ?? 0).toFixed(2)}`
                : `Bs. ${((user.walletBalance ?? 0) * bcvRate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </span>
          </div>
        </div>

        {/* Bottom Card Footer with Quick CTA */}
        <div className="flex items-center justify-between pt-4 border-t border-white/15">
          <div>
            <span className="text-[10px] text-white/60 uppercase tracking-wider block">Titular</span>
            <span className="text-xs font-semibold tracking-wide uppercase">{user.name}</span>
          </div>
          <button
            onClick={onRequestLoan}
            className="px-4 py-2 rounded-xl bg-white text-ubii-purpleDark font-bold text-xs shadow-md hover:bg-slate-100 active:scale-95 transition-all flex items-center gap-1.5"
          >
            <Zap className="w-3.5 h-3.5 fill-ubii-purple" />
            <span>Retirar Ahora</span>
          </button>
        </div>
      </div>
    </div>
  );
};
