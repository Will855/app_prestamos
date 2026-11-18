import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { Sparkles, Trophy, Zap } from 'lucide-react';

interface LevelUpCelebrationProps {
  isOpen: boolean;
  onClose: () => void;
  newTierName: string;
  newLimit: number;
}

export const LevelUpCelebration: React.FC<LevelUpCelebrationProps> = ({
  isOpen,
  onClose,
  newTierName,
  newLimit,
}) => {
  useEffect(() => {
    if (isOpen) {
      // Fire confetti burst
      const end = Date.now() + 2 * 1000;
      const colors = ['#00F2FE', '#6C5CE7', '#F59E0B', '#10B981'];

      (function frame() {
        confetti({
          particleCount: 4,
          angle: 60,
          spread: 55,
          origin: { x: 0 },
          colors: colors,
        });
        confetti({
          particleCount: 4,
          angle: 120,
          spread: 55,
          origin: { x: 1 },
          colors: colors,
        });

        if (Date.now() < end) {
          requestAnimationFrame(frame);
        }
      })();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-sm rounded-3xl p-6 bg-gradient-to-b from-ubii-cardElevated to-ubii-bg border border-amber-500/40 text-center shadow-2xl relative animate-scale-up">
        {/* Glow halo */}
        <div className="w-24 h-24 rounded-full bg-gradient-to-tr from-amber-500 to-ubii-cyan opacity-25 filter blur-xl absolute -top-8 left-1/2 -translate-x-1/2" />

        <div className="w-20 h-20 rounded-3xl bg-gradient-to-tr from-amber-500 to-amber-300 p-0.5 mx-auto mb-4 flex items-center justify-center shadow-lg shadow-amber-500/30 animate-bounce">
          <div className="w-full h-full bg-ubii-card rounded-3xl flex items-center justify-center">
            <Trophy className="w-10 h-10 text-amber-400 fill-amber-400" />
          </div>
        </div>

        <span className="px-3 py-1 rounded-full bg-amber-500/20 text-amber-400 font-extrabold text-[10px] uppercase tracking-wider mb-2 inline-block border border-amber-500/30">
          ¡Felicidades Prestatario!
        </span>

        <h2 className="text-2xl font-black text-white tracking-tight mb-2">
          ¡Has Subido de Nivel!
        </h2>

        <p className="text-xs text-slate-300 mb-6 leading-relaxed">
          Por tu puntualidad impecable en los pagos, tu cuenta ha sido promovida a:
          <b className="text-amber-400 block text-sm mt-1">{newTierName}</b>
        </p>

        {/* New Limit Unlocked Box */}
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 mb-6">
          <span className="text-[11px] text-amber-200 uppercase font-semibold tracking-wider block">
            Nuevo Límite Disponible
          </span>
          <div className="flex items-baseline justify-center gap-1 mt-1">
            <span className="text-2xl font-bold text-amber-400">$</span>
            <span className="text-4xl font-extrabold text-white">{newLimit.toFixed(2)}</span>
            <span className="text-xs font-semibold text-slate-400">USD</span>
          </div>
        </div>

        <button
          onClick={onClose}
          className="w-full py-4 rounded-2xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 active:scale-[0.98] transition font-extrabold text-sm text-black flex items-center justify-center gap-2 shadow-lg shadow-amber-500/30"
        >
          <Sparkles className="w-4 h-4 fill-black" />
          <span>¡Disfrutar Mi Nuevo Cupo!</span>
        </button>
      </div>
    </div>
  );
};
