import React, { useEffect, useState } from 'react';
import { Trophy, CheckCircle2, Lock, Flame, Star } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { UserCreditProfile, Mission } from '../types';
import { apiService, GamificationTierRule } from '../services/apiService';
import { formatUSD } from '../utils/format';

interface LevelRoadmapModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserCreditProfile;
  missions: Mission[];
}

export const LevelRoadmapModal: React.FC<LevelRoadmapModalProps> = ({
  isOpen,
  onClose,
  user,
  missions,
}) => {
  const [ruleTiers, setRuleTiers] = useState<GamificationTierRule[] | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    apiService
      .getGamificationRules()
      .then((rules) => {
        if (!cancelled && Array.isArray(rules.tiers)) {
          setRuleTiers(rules.tiers);
        }
      })
      .catch(() => {
        // Fallback silencioso a valores locales si no hay red
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const fallbackTiers: GamificationTierRule[] = [
    { id: 'bronce', label: 'Nivel 1: Semilla', limit: 50, required_streak: 0, min_score: 0, description: 'Línea de arranque para nuevos prestatarios.' },
    { id: 'plata', label: 'Nivel 2: Crecimiento (Plata)', limit: 150, required_streak: 12, min_score: 450, description: 'Requiere historial sólido de pagos puntuales.' },
    { id: 'oro', label: 'Nivel 3: Consolidación (Oro)', limit: 400, required_streak: 24, min_score: 650, description: 'Desbloquea tasas preferenciales y mayores plazos.' },
    { id: 'platino', label: 'Nivel 4: Líder (Platino)', limit: 1000, required_streak: 48, min_score: 850, description: 'Crédito premium de alta rotación.' },
  ];

  const sourceTiers = ruleTiers && ruleTiers.length > 0 ? ruleTiers : fallbackTiers;
  const currentIdx = sourceTiers.findIndex((t) => t.id === user.tier);

  const tiers = sourceTiers.map((t, idx) => ({
    id: t.id,
    name: t.label,
    limit: formatUSD(t.limit),
    description:
      t.required_streak > 0
        ? `Requiere ${t.required_streak} cuotas saldadas${t.min_score > 0 ? ` y ${t.min_score} pts` : ''}. ${t.description || ''}`.trim()
        : t.description || 'Línea de arranque.',
    unlocked: currentIdx >= 0 ? idx <= currentIdx : t.id === 'bronce',
    current: user.tier === t.id,
  }));

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Camino de niveles"
      subtitle={
        <>
          Score actual: <span className="ubii-num font-semibold text-ubii-ink">{user.score} pts</span>
        </>
      }
      icon={<Trophy className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-5">
        {/* Estado actual */}
        <div className="ubii-inset-box p-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-sm bg-ubii-surface border border-ubii-border flex items-center justify-center text-ubii-brass shrink-0">
              <Flame className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-body font-semibold text-ubii-ink">
                Racha activa: <span className="ubii-num">{user.streak}</span> pagos
              </p>
              <p className="text-meta text-ubii-muted">
                Faltan <span className="ubii-num">{user.paymentsToNextTier}</span> para tu próximo aumento
              </p>
            </div>
          </div>
          <span className="ubii-badge-ok shrink-0">Activo</span>
        </div>

        {/* Escalafon */}
        <section aria-labelledby="tiers-title">
          <h3 id="tiers-title" className="text-h2 text-ubii-ink mb-2">
            Escalafón crediticio
          </h3>
          <ul className="divide-y divide-ubii-border border-y border-ubii-border">
            {tiers.map((t) => (
              <li key={t.id} className={`py-3 ${t.unlocked ? '' : 'opacity-70'}`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-body font-semibold text-ubii-ink truncate">{t.name}</span>
                    {t.current && <span className="ubii-badge-ok shrink-0">Tu nivel</span>}
                  </div>
                  <span className="ubii-num text-body font-semibold text-ubii-ink shrink-0 inline-flex items-center gap-1">
                    {!t.unlocked && <Lock className="w-4 h-4 text-ubii-muted" strokeWidth={1.75} aria-hidden="true" />}
                    {t.limit}
                  </span>
                </div>
                <p className="text-meta text-ubii-muted mt-1">{t.description}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* Misiones */}
        <section aria-labelledby="missions-title">
          <h3 id="missions-title" className="text-h2 text-ubii-ink mb-2">
            Misiones de puntos
          </h3>
          <ul className="divide-y divide-ubii-border border-y border-ubii-border">
            {missions.map((m) => (
              <li key={m.id} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`w-8 h-8 rounded-sm flex items-center justify-center shrink-0 ${
                      m.completed ? 'bg-ubii-ok-bg text-ubii-ok' : 'bg-ubii-inset text-ubii-muted'
                    }`}
                  >
                    {m.completed ? (
                      <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    ) : (
                      <Star className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-body font-semibold text-ubii-ink">{m.title}</p>
                    <p className="text-meta text-ubii-muted">{m.description}</p>
                  </div>
                </div>
                <span
                  className={`ubii-num text-meta font-semibold shrink-0 ${
                    m.completed ? 'text-ubii-ok' : 'text-ubii-brass'
                  }`}
                >
                  +{m.points} pts
                </span>
              </li>
            ))}
          </ul>
        </section>

        <button type="button" onClick={onClose} className="ubii-btn-secondary w-full">
          Cerrar
        </button>
      </div>
    </ModalShell>
  );
};
