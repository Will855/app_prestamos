import React from 'react';
import { Flame, Trophy, ChevronRight, TrendingUp } from 'lucide-react';
import { UserCreditProfile } from '../types';

interface GamificationBarProps {
  user: UserCreditProfile;
  onOpenRoadmap: () => void;
}

export const GamificationBar: React.FC<GamificationBarProps> = ({ user, onOpenRoadmap }) => {
  const isMaxTier = user.tier === 'platino';
  const totalSteps = user.tier === 'oro' ? 4 : 3;
  const progressPercent = isMaxTier
    ? 100
    : Math.max(0, Math.min(100, Math.round(((totalSteps - user.paymentsToNextTier) / totalSteps) * 100)));

  return (
    <div className="px-5 mt-4">
      <div
        onClick={onOpenRoadmap}
        className="w-full rounded-2xl p-4 bg-ubii-card border border-ubii-border hover:border-ubii-purple/40 cursor-pointer transition-all active:scale-[0.99] shadow-sm"
      >
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-ubii-purple/20 flex items-center justify-center text-ubii-purpleLight">
              <Trophy className="w-4 h-4" />
            </div>
            <div>
              <span className="text-xs font-bold text-white block">
                Nivel {user.tierName}
              </span>
              {isMaxTier ? (
                <span className="text-[11px] text-amber-400 font-semibold">
                  🏆 ¡Nivel Platino VIP alcanzado! Beneficios máximos
                </span>
              ) : (
                <span className="text-[11px] text-slate-400">
                  Paga {user.paymentsToNextTier} {user.paymentsToNextTier === 1 ? 'cuota' : 'cuotas'} a tiempo para desbloquear <b className="text-ubii-cyan">${user.nextTierLimit}</b>
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center text-slate-400 hover:text-white transition">
            <ChevronRight className="w-4 h-4" />
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden mb-3">
          <div
            className="h-full rounded-full bg-gradient-to-r from-ubii-purple to-ubii-cyan transition-all duration-700 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Gamified Badges Row */}
        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-white/5">
          <div className="flex items-center gap-1.5 text-amber-400 font-semibold">
            <Flame className="w-3.5 h-3.5 fill-amber-400 animate-bounce" />
            <span>Racha de {user.streak} pagos puntuales</span>
          </div>

          <div className="flex items-center gap-1 text-slate-300 font-medium">
            <TrendingUp className="w-3.5 h-3.5 text-ubii-emerald" />
            <span>Score: <b className="text-white">{user.score} pts</b></span>
          </div>
        </div>
      </div>
    </div>
  );
};
