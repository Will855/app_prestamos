import React from 'react';
import { Flame, ChevronRight, TrendingUp } from 'lucide-react';
import { UserCreditProfile } from '../types';
import { formatUSD } from '../utils/format';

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
    <button
      type="button"
      onClick={onOpenRoadmap}
      className="ubii-card w-full p-4 text-left transition-colors duration-150 ease-ubii hover:bg-ubii-inset/60 active:bg-ubii-inset"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-body font-semibold text-ubii-ink">{user.tierName}</p>
          <p className="text-meta text-ubii-muted mt-0.5">
            {isMaxTier ? (
              'Nivel máximo alcanzado.'
            ) : (
              <>
                Paga {user.paymentsToNextTier} {user.paymentsToNextTier === 1 ? 'cuota' : 'cuotas'} a tiempo para
                desbloquear <span className="ubii-num font-semibold text-ubii-ink">{formatUSD(user.nextTierLimit)}</span>.
              </>
            )}
          </p>
        </div>
        <ChevronRight className="w-5 h-5 text-ubii-muted shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
      </div>

      <div
        role="progressbar"
        aria-label="Progreso hacia el siguiente nivel"
        aria-valuenow={progressPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-3 h-1.5 rounded-full bg-ubii-inset overflow-hidden"
      >
        <div className="h-full bg-ubii-accent" style={{ width: `${progressPercent}%` }} />
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-meta text-ubii-muted">
        <span className="inline-flex items-center gap-1.5">
          <Flame className="w-4 h-4 text-ubii-brass shrink-0" strokeWidth={1.75} aria-hidden="true" />
          Racha: <span className="ubii-num font-semibold text-ubii-ink">{user.streak}</span> pagos puntuales
        </span>
        <span className="inline-flex items-center gap-1.5">
          <TrendingUp className="w-4 h-4 text-ubii-ok shrink-0" strokeWidth={1.75} aria-hidden="true" />
          Score: <span className="ubii-num font-semibold text-ubii-ink">{user.score}</span> pts
        </span>
      </div>
    </button>
  );
};
