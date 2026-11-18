import axios from 'axios';
import { config } from '../config/env.js';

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
  async getBcvRate(): Promise<{
    rate: number;
    currency: string;
    source: string;
    lastUpdated: string;
    fromCache: boolean;
  }> {
    const now = Date.now();
    const cacheTtlMs = config.bcv.cacheTtlSeconds * 1000;

    // Check memory cache
    if (cachedRate && now - cachedRate.timestamp < cacheTtlMs) {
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

      if (response.data && response.data.promedio && typeof response.data.promedio === 'number') {
        const rate = response.data.promedio;
        const lastUpdated = response.data.fechaActualizacion || new Date().toISOString();

        cachedRate = {
          rate,
          source: 'bcv_oficial_dolarapi',
          lastUpdated,
          timestamp: now,
        };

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
    const fallbackRate = config.bcv.fallbackRate || 896.12;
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
   * Cálculo transparente de IGTF (3%) para operaciones en divisas o criptoactivos
   */
  async calculateIgtf(
    amountUSD: number,
    paymentMethod: 'pago_movil' | 'binance_usdt' | 'usd_cash' | 'zelle' | 'transferencia_bs'
  ) {
    const { rate: bcvRate, lastUpdated } = await this.getBcvRate();
    const isForeignCurrency = ['binance_usdt', 'usd_cash', 'zelle'].includes(paymentMethod);

    const igtfPercentage = isForeignCurrency ? 3.0 : 0.0;
    const igtfRate = isForeignCurrency ? 0.03 : 0.0;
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
        ? 'Aplica alícuota del 3% correspondiente a la Ley de Impuesto a las Grandes Transacciones Financieras (IGTF) en divisas/criptoactivos.'
        : 'Operación en Bolívares exenta de IGTF según providencia administrativa SENIAT.',
    };
  },
};
