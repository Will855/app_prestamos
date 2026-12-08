import { useState, useCallback, useEffect, useRef } from 'react';
import {
  staffService,
  type StaffIdentity,
  type StaffPortfolio,
  type StaffBorrower,
  type StaffLoan,
  type DelinquencyItem,
  type BorrowerDetail,
} from '../services/staffService';
import { subscribeToQueue } from '../services/syncEngine';
import { readSnapshot } from '../services/localDb';
import { db } from '../services/localDb';
import { formatUSD } from '../utils/format';

interface UseUbiiStaffProps {
  onToast?: (msg: string) => void;
}

/**
 * Hook del contexto de prestamista.
 *
 * Mantiene el estado de la cartera y expone las acciones operativas
 * (originar credito, registrar cobranza). Todos los lectores degradan a
 * cache local cuando no hay red, para que el prestamista pueda trabajar
 * en campo sin cobertura.
 */
export function useUbiiStaff({ onToast }: UseUbiiStaffProps = {}) {
  const [identity, setIdentity] = useState<StaffIdentity | null>(null);
  const [portfolio, setPortfolio] = useState<StaffPortfolio | null>(null);
  const [borrowers, setBorrowers] = useState<StaffBorrower[]>([]);
  const [loans, setLoans] = useState<StaffLoan[]>([]);
  const [delinquency, setDelinquency] = useState<DelinquencyItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [queuePending, setQueuePending] = useState(0);
  const [queueFailed, setQueueFailed] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const toastRef = useRef(onToast);
  useEffect(() => {
    toastRef.current = onToast;
  });

  // ------------------------------------------------------------- carga
  const loadIdentity = useCallback(async () => {
    try {
      const me = await staffService.getIdentity();
      setIdentity(me);
      return me;
    } catch (err: any) {
      // Si el backend responde 403, la cuenta no es personal: el App
      // mostrara el flujo de prestatario.
      setError(err?.message || 'No se pudo verificar la identidad de personal.');
      return null;
    }
  }, []);

  const loadPortfolio = useCallback(async () => {
    try {
      const data = await staffService.getPortfolio();
      setPortfolio(data);
      return data;
    } catch (err: any) {
      const cached = await readSnapshot<StaffPortfolio>(db.meta, 'staff:portfolio');
      if (cached) {
        setPortfolio(cached.payload);
        return cached.payload;
      }
      console.warn('[staff] No se pudo cargar la cartera:', err);
      return null;
    }
  }, []);

  const loadBorrowers = useCallback(async (search?: string) => {
    try {
      const data = await staffService.getBorrowers(search);
      setBorrowers(data);
      return data;
    } catch (err: any) {
      console.warn('[staff] No se pudieron cargar los prestatarios:', err);
      return [];
    }
  }, []);

  const loadLoans = useCallback(async (status = 'all') => {
    try {
      const data = await staffService.getLoans(status);
      setLoans(data);
      return data;
    } catch (err: any) {
      const cached = await readSnapshot<StaffLoan[]>(db.meta, 'staff:loans');
      if (cached) {
        setLoans(cached.payload);
        return cached.payload;
      }
      console.warn('[staff] No se pudieron cargar los creditos:', err);
      return [];
    }
  }, []);

  const loadDelinquency = useCallback(async () => {
    try {
      const data = await staffService.getDelinquency();
      setDelinquency(data);
      return data;
    } catch (err: any) {
      const cached = await readSnapshot<DelinquencyItem[]>(db.meta, 'staff:delinquency');
      if (cached) {
        setDelinquency(cached.payload);
        return cached.payload;
      }
      console.warn('[staff] No se pudo cargar la morosidad:', err);
      return [];
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    try {
      await Promise.all([
        loadPortfolio(),
        loadBorrowers(),
        loadLoans(),
        loadDelinquency(),
      ]);
    } finally {
      setIsLoading(false);
    }
  }, [loadPortfolio, loadBorrowers, loadLoans, loadDelinquency]);

  // Carga inicial: primero la identidad (determina si hay modulo de personal).
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const me = await loadIdentity();
      if (cancelled || !me) {
        if (!cancelled) setIsLoading(false);
        return;
      }
      await refreshAll();
    })();

    return () => {
      cancelled = true;
    };
  }, [loadIdentity, refreshAll]);

  // Estado de red.
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      void refreshAll();
    };
    const onOffline = () => setIsOffline(true);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshAll]);

  // Cola de sincronizacion.
  useEffect(() => {
    return subscribeToQueue((pending, failed) => {
      setQueuePending(pending);
      setQueueFailed(failed);
    });
  }, []);

  // ------------------------------------------------------------- acciones

  /**
   * Origina un credito a nombre del prestamista.
   */
  const disburseLoan = useCallback(
    async (params: {
      profileId: string;
      amount: number;
      termWeeks: number;
      bankAccountId: string;
      channel?: string;
    }) => {
      const result = await staffService.disburseLoan({
        ...params,
        idempotencyKey: `disb_${params.profileId}_${params.amount}_${params.termWeeks}_${Date.now()}`,
      });
      await refreshAll();
      toastRef.current?.(
        `Crédito de ${formatUSD(params.amount)} otorgado. Número ${result.loanNumber}.`
      );
      return result;
    },
    [refreshAll]
  );

  /**
   * Registra una cobranza en campo.
   */
  const registerCollection = useCallback(
    async (params: {
      installmentId: string;
      amount: number;
      method?: string;
      notes?: string | null;
      reference?: string | null;
      idempotencyKey?: string;
    }) => {
      const result = await staffService.registerCollection(params);
      await refreshAll();
      toastRef.current?.(`Cobranza de ${formatUSD(params.amount)} registrada.`);
      return result;
    },
    [refreshAll]
  );

  const getBorrowerDetail = useCallback(
    async (profileId: string): Promise<BorrowerDetail | null> => {
      try {
        return await staffService.getBorrowerDetail(profileId);
      } catch (err: any) {
        console.warn('[staff] No se pudo cargar la ficha del prestatario:', err);
        return null;
      }
    },
    []
  );

  return {
    identity,
    portfolio,
    borrowers,
    loans,
    delinquency,
    isLoading,
    isOffline,
    queuePending,
    queueFailed,
    error,
    refreshAll,
    loadBorrowers,
    loadLoans,
    loadDelinquency,
    loadPortfolio,
    getBorrowerDetail,
    disburseLoan,
    registerCollection,
  };
}
