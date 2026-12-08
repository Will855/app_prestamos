import React, { useEffect, useState } from 'react';
import { X, Trophy, CheckCircle2, Lock, Flame, Star } from 'lucide-react';
import { UserCreditProfile, Mission } from '../types';
import { apiService, GamificationTierRule } from '../services/apiService';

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
    limit: `$${Number(t.limit).toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
    description:
      t.required_streak > 0
        ? `Requiere ${t.required_streak} cuotas saldadas${t.min_score > 0 ? ` y ${t.min_score} pts` : ''}. ${t.description || ''}`.trim()
        : t.description || 'Línea de arranque.',
    unlocked: currentIdx >= 0 ? idx <= currentIdx : t.id === 'bronce',
    current: user.tier === t.id,
  }));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[90vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 flex items-center justify-center text-amber-400">
              <Trophy className="w-4 h-4 fill-amber-400" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Camino de Niveles</h2>
              <span className="text-xs text-slate-400">Tu Score actual: {user.score} pts</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Current status pill */}
        <div className="p-4 rounded-2xl bg-gradient-to-r from-ubii-purpleDark to-slate-900 border border-ubii-purple/30 mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-ubii-purple flex items-center justify-center font-bold text-white shadow-ubii-purple">
              <Flame className="w-5 h-5 fill-amber-400 text-amber-400" />
            </div>
            <div>
              <span className="text-xs font-bold text-white block">Racha Activa: {user.streak} Pagos</span>
              <span className="text-[11px] text-slate-300">Faltan {user.paymentsToNextTier} para tu próximo aumento</span>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-ubii-cyan/20 text-ubii-cyan text-[10px] font-bold uppercase">
            Activo
          </span>
        </div>

        {/* Levels Tree */}
        <div className="mb-6 space-y-3">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Escalafón Crediticio</h3>

          {tiers.map((t, idx) => (
            <div
              key={t.id}
              className={`p-4 rounded-2xl border transition-all ${
                t.current
                  ? 'bg-ubii-cardElevated border-ubii-cyan shadow-ubii-cyan/20 shadow-md'
                  : t.unlocked
                  ? 'bg-ubii-card border-slate-700/60 opacity-90'
                  : 'bg-slate-950/60 border-white/5 opacity-60'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-white">{t.name}</span>
                  {t.current && (
                    <span className="px-2 py-0.5 rounded-full bg-ubii-cyan text-black font-extrabold text-[9px] uppercase">
                      Tu Nivel
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 font-bold text-xs">
                  {t.unlocked ? (
                    <span className="text-ubii-cyan">{t.limit}</span>
                  ) : (
                    <span className="text-slate-500 flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5" /> {t.limit}
                    </span>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">{t.description}</p>
            </div>
          ))}
        </div>

        {/* Missions Section */}
        <div className="space-y-3 mb-6">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Misiones de Puntos</span>
            <span className="text-ubii-cyan font-semibold">Gana Score</span>
          </h3>

          {missions.map((m) => (
            <div
              key={m.id}
              className="p-3.5 rounded-2xl bg-ubii-cardElevated/80 border border-white/5 flex items-center justify-between text-xs"
            >
              <div className="flex items-center gap-3">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                  m.completed ? 'bg-ubii-emerald/20 text-ubii-emerald' : 'bg-slate-800 text-slate-400'
                }`}>
                  {m.completed ? <CheckCircle2 className="w-4 h-4" /> : <Star className="w-4 h-4" />}
                </div>
                <div>
                  <span className="font-semibold text-white block">{m.title}</span>
                  <span className="text-[11px] text-slate-400">{m.description}</span>
                </div>
              </div>
              <span className={`font-bold text-xs ${m.completed ? 'text-ubii-emerald' : 'text-amber-400'}`}>
                +{m.points} pts
              </span>
            </div>
          ))}
        </div>

        <button
          onClick={onClose}
          className="w-full py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-[0.98] transition font-bold text-xs text-white"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
};
