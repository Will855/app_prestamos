import React, { useEffect } from 'react';
import { Trophy } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { fireConfetti } from '../utils/celebration';
import { formatUSD } from '../utils/format';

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
  useDialog(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    // El confeti no se lanza si la persona pidio menos movimiento.
    fireConfetti({ particleCount: 70, spread: 60 });
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="ubii-backdrop items-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="level-up-title"
        className="w-full max-w-sm bg-ubii-surface text-ubii-ink border border-ubii-border rounded-lg shadow-overlay p-5 text-center animate-fade-in"
      >
        <span className="w-12 h-12 rounded-sm bg-ubii-warn-bg text-ubii-brass flex items-center justify-center mx-auto">
          <Trophy className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" />
        </span>

        <h2 id="level-up-title" className="text-h1 text-ubii-ink mt-3">
          Subiste de nivel
        </h2>
        <p className="text-body text-ubii-muted mt-1">
          Por pagar tus cuotas a tiempo, tu cuenta ahora es <strong className="font-semibold text-ubii-ink">{newTierName}</strong>.
        </p>

        <div className="ubii-ledger mt-4 p-4">
          <p className="text-meta text-ubii-ground/75">Nuevo cupo disponible</p>
          <p className="text-figure ubii-num text-ubii-ground mt-1">{formatUSD(newLimit)}</p>
        </div>

        <button type="button" onClick={onClose} className="ubii-btn-primary w-full mt-4">
          Usar mi nuevo cupo
        </button>
      </div>
    </div>
  );
};
