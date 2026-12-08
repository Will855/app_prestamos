import { query } from '../config/db.js';
import { AppError } from '../middlewares/errorHandler.js';

export interface GamificationTierRule {
  id: 'bronce' | 'plata' | 'oro' | 'platino' | string;
  label: string;
  limit: number;
  required_streak: number;
  min_score: number;
  description?: string;
}

export interface GamificationRulesPayload {
  points_per_installment: number;
  max_score: number;
  tiers: GamificationTierRule[];
  tier_interest?: Record<string, number>;
}

export const gamificationService = {
  /**
   * Obtener las reglas vigentes de gamificación desde public.ubii_lending_rules
   */
  async getRules(): Promise<GamificationRulesPayload> {
    const res = await query(
      `SELECT id, payload FROM public.ubii_lending_rules WHERE id IN ('gamification_rules', 'tier_interest')`
    );

    const rulesRow = res.rows.find((r: any) => r.id === 'gamification_rules');
    if (!rulesRow?.payload) {
      throw new AppError('No se encontraron reglas de gamificación configuradas.', 404);
    }

    const interestRow = res.rows.find((r: any) => r.id === 'tier_interest');
    const payload = rulesRow.payload as GamificationRulesPayload;
    if (interestRow?.payload) {
      payload.tier_interest = interestRow.payload as Record<string, number>;
    }

    return payload;
  },

  /**
   * Actualizar reglas de gamificación y sincronizar tier_limits en ubii_lending_rules
   */
  async updateRules(
    input: GamificationRulesPayload,
    updatedBy?: string
  ): Promise<GamificationRulesPayload> {
    if (!input || !Array.isArray(input.tiers) || input.tiers.length === 0) {
      throw new AppError('Debe especificar la lista de niveles (tiers).', 400);
    }

    const points = Number(input.points_per_installment);
    const maxScore = Number(input.max_score);

    if (!Number.isInteger(points) || points < 0 || points > 500) {
      throw new AppError('points_per_installment debe ser un entero entre 0 y 500.', 400);
    }
    if (!Number.isInteger(maxScore) || maxScore < 100 || maxScore > 10000) {
      throw new AppError('max_score debe ser un entero entre 100 y 10000.', 400);
    }

    const sanitizedTiers: GamificationTierRule[] = input.tiers.map((t, idx) => {
      const limit = Number(Number(t.limit).toFixed(2));
      const reqStreak = Number(t.required_streak);
      const minScore = Number(t.min_score ?? 0);

      if (!t.id || !t.label) {
        throw new AppError(`El nivel #${idx + 1} debe tener id y label.`, 400);
      }
      if (!Number.isFinite(limit) || limit <= 0) {
        throw new AppError(`El límite del nivel ${t.id} debe ser mayor a 0.`, 400);
      }
      if (!Number.isInteger(reqStreak) || reqStreak < 0) {
        throw new AppError(`La racha requerida del nivel ${t.id} debe ser >= 0.`, 400);
      }
      if (!Number.isInteger(minScore) || minScore < 0 || minScore > maxScore) {
        throw new AppError(`El score mínimo del nivel ${t.id} debe estar entre 0 y ${maxScore}.`, 400);
      }

      return {
        id: t.id,
        label: String(t.label).trim(),
        limit,
        required_streak: reqStreak,
        min_score: minScore,
        description: t.description ? String(t.description).trim() : '',
      };
    });

    // Validar que los límites y rachas sean crecientes
    for (let i = 1; i < sanitizedTiers.length; i++) {
      if (sanitizedTiers[i].required_streak < sanitizedTiers[i - 1].required_streak) {
        throw new AppError(
          `Las cuotas requeridas de ${sanitizedTiers[i].id} no pueden ser menores a las de ${sanitizedTiers[i - 1].id}.`,
          400
        );
      }
      if (sanitizedTiers[i].limit < sanitizedTiers[i - 1].limit) {
        throw new AppError(
          `El cupo de ${sanitizedTiers[i].id} no puede ser menor al de ${sanitizedTiers[i - 1].id}.`,
          400
        );
      }
    }

    const payload: GamificationRulesPayload = {
      points_per_installment: points,
      max_score: maxScore,
      tiers: sanitizedTiers,
    };

    await query(
      `UPDATE public.ubii_lending_rules
       SET payload = $1::jsonb,
           updated_at = NOW(),
           updated_by = $2
       WHERE id = 'gamification_rules'`,
      [JSON.stringify(payload), updatedBy || null]
    );

    // Sincronizar tier_limits para que originación y gamificación compartan los mismos topes
    const tierLimits: Record<string, { max_amount: number }> = {};
    for (const t of sanitizedTiers) {
      tierLimits[t.id] = { max_amount: t.limit };
    }

    await query(
      `UPDATE public.ubii_lending_rules
       SET payload = $1::jsonb,
           updated_at = NOW(),
           updated_by = $2
       WHERE id = 'tier_limits'`,
      [JSON.stringify(tierLimits), updatedBy || null]
    );

    return payload;
  },
};
