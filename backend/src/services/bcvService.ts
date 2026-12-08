import axios from 'axios';
import { config } from '../config/env.js';
import { pool } from '../config/db.js';

interface CachedRate {
  rate: number;
  source: string;
  lastUpdated: string;
  timestamp: number;
}

let cachedRate: CachedRate | null = null;

export const bcvService = {
  /**
   * Obtener cotización oficial BCV (USD/VES) con caché en memoria y fallback dinámico.
   */
  async getBcvRate(forceRefresh: boolean = false): Promise<{
    rate: number;
    currency: string;
    source: string;
    lastUpdated: string;
    fromCache: boolean;
  }> {
    const now = Date.now();
    const cacheTtlMs = config.bcv.cacheTtlSeconds * 1000;

    // Check memory cache unless an explicit refresh is requested (e.g. scheduled/manual job)
    if (!forceRefresh && cachedRate && now - cachedRate.timestamp < cacheTtlMs) {
      return {
        rate: cachedRate.rate,
        currency: 'USD/VES',
        source: cachedRate.source,
        lastUpdated: cachedRate.lastUpdated,
        fromCache: true,
      };
    }

    // Try fetching from official / reliable BCV provider
    try {
      const response = await axios.get('https://ve.dolarapi.com/v1/dolares/oficial', {
        timeout: 3500,
      });

      if (
        response.data &&
        typeof response.data.promedio === 'number' &&
        Number.isFinite(response.data.promedio) &&
        response.data.promedio > 0 &&
        response.data.promedio < 1_000_000
      ) {
        const rate = response.data.promedio;
        const lastUpdated = response.data.fechaActualizacion || new Date().toISOString();

        cachedRate = {
          rate,
          source: 'bcv_oficial_dolarapi',
          lastUpdated,
          timestamp: now,
        };

        // Mantener sincronizada la tasa BCV en ubii_system_settings para RPCs SQL (P2P / QR).
        await pool
          .query(
            `INSERT INTO public.ubii_system_settings (key, value, description)
             VALUES ('bcv_rate', to_jsonb($1::numeric), 'Tasa oficial BCV USD/VES')
             ON CONFLICT (key) DO UPDATE SET value = to_jsonb($1::numeric), updated_at = NOW()`,
            [rate]
          )
          .catch(() => {});

        return {
          rate,
          currency: 'USD/VES',
          source: 'bcv_oficial_dolarapi',
          lastUpdated,
          fromCache: false,
        };
      }
    } catch (err: any) {
      console.warn('[BCV Service] Primary rate fetch failed, checking fallback:', err.message);
    }

    // Secondary fallback: previous cache if available even if expired
    if (cachedRate) {
      return {
        rate: cachedRate.rate,
        currency: 'USD/VES',
        source: `${cachedRate.source}_stale_cache`,
        lastUpdated: cachedRate.lastUpdated,
        fromCache: true,
      };
    }

    // Default emergency fallback
    const configuredFallback = config.bcv.fallbackRate;
    const fallbackRate =
      typeof configuredFallback === 'number' &&
      Number.isFinite(configuredFallback) &&
      configuredFallback > 0 &&
      configuredFallback < 1_000_000
        ? configuredFallback
        : 896.12;
    const fallbackDate = new Date().toISOString();

    cachedRate = {
      rate: fallbackRate,
      source: 'static_fallback_bcv',
      lastUpdated: fallbackDate,
      timestamp: now,
    };

    return {
      rate: fallbackRate,
      currency: 'USD/VES',
      source: 'static_fallback_bcv',
      lastUpdated: fallbackDate,
      fromCache: false,
    };
  },

  /**
   * Obtiene la alícuota de IGTF desde la tabla ubii_lending_rules ('igtf_rate').
   * Si la BD no está disponible o la regla no existe, usa 3.00% como fallback seguro.
   */
  async getIgtfRate(): Promise<number> {
    try {
      const res = await pool.query<{ payload: { rate_percent?: number } }>(
        "SELECT payload FROM public.ubii_lending_rules WHERE id = 'igtf_rate'"
      );
      const rate = res.rows[0]?.payload?.rate_percent;
      if (typeof rate === 'number' && !isNaN(rate) && rate >= 0) {
        return rate;
      }
    } catch (err: any) {
      console.warn('[BCV Service] No se pudo leer igtf_rate desde ubii_lending_rules, usando fallback 3.0%:', err?.message);
    }
    return 3.0;
  },

  /**
   * Cálculo transparente de IGTF para operaciones en divisas o criptoactivos.
   * La alícuota se obtiene dinámicamente de ubii_lending_rules (fuente única de verdad).
   */
  async calculateIgtf(
    amountUSD: number,
    paymentMethod: 'pago_movil' | 'binance_usdt' | 'usd_cash' | 'zelle' | 'transferencia_bs'
  ) {
    const { rate: bcvRate, lastUpdated } = await this.getBcvRate();
    const isForeignCurrency = ['binance_usdt', 'usd_cash', 'zelle'].includes(paymentMethod);

    const configuredIgtf = isForeignCurrency ? await this.getIgtfRate() : 0.0;
    const igtfPercentage = configuredIgtf;
    const igtfRate = igtfPercentage / 100.0;
    const igtfAmountUSD = Number((amountUSD * igtfRate).toFixed(2));
    const totalAmountUSD = Number((amountUSD + igtfAmountUSD).toFixed(2));
    const totalAmountVES = Number((totalAmountUSD * bcvRate).toFixed(2));

    return {
      baseAmountUSD: amountUSD,
      paymentMethod,
      isForeignCurrency,
      igtfPercentage,
      igtfAmountUSD,
      totalAmountUSD,
      bcvRate,
      totalAmountVES,
      lastUpdatedBcv: lastUpdated,
      legalNote: isForeignCurrency
        ? `Aplica alícuota del ${igtfPercentage}% correspondiente a la Ley de Impuesto a las Grandes Transacciones Financieras (IGTF) en divisas/criptoactivos.`
        : 'Operación en Bolívares exenta de IGTF según providencia administrativa SENIAT.',
    };
  },
};
