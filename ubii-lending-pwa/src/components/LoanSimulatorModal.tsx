import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  AlertCircle,
  Building2,
  Plus,
  Smartphone,
  Calculator,
  Loader2,
} from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { formatUSD } from '../utils/format';
import { UserCreditProfile, BankAccount } from '../types';
import { apiService, type LoanQuote } from '../services/apiService';
import { BankAccountModal } from './BankAccountModal';

interface LoanSimulatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserCreditProfile;
  onSubmitLoan: (amount: number, termWeeks: number, bankAccountId?: string) => Promise<void> | void;
}

export const LoanSimulatorModal: React.FC<LoanSimulatorModalProps> = ({
  isOpen,
  onClose,
  user,
  onSubmitLoan,
}) => {
  const minAmount = 20;
  const maxAmount = Math.max(minAmount, user.availableLimit);
  const [selectedAmount, setSelectedAmount] = useState<number>(Math.min(100, maxAmount));
  const [termWeeks, setTermWeeks] = useState<number>(4); // 4 semanas por defecto
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [isLoadingBanks, setIsLoadingBanks] = useState<boolean>(true);
  const [isAddBankOpen, setIsAddBankOpen] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<LoanQuote | null>(null);
  const [isQuoting, setIsQuoting] = useState<boolean>(false);

  // Resync selectedAmount and clear errors when opening modal
  useEffect(() => {
    if (!isOpen) return;
    setSelectedAmount(Math.min(100, Math.max(minAmount, user.availableLimit)));
    setError(null);
  }, [isOpen, user.availableLimit, minAmount]);

  // Fetch registered bank accounts
  const loadBankAccounts = useCallback(async () => {
    if (!user.id) return;
    setIsLoadingBanks(true);
    try {
      const accounts = await apiService.getBankAccounts(user.id);
      setBankAccounts(accounts || []);
      if (accounts && accounts.length > 0) {
        const def = accounts.find((a: BankAccount) => a.isDefault) || accounts[0];
        setSelectedBankId(def.id);
      } else {
        setSelectedBankId('');
      }
    } catch (e) {
      console.warn('Error loading bank accounts:', e);
    } finally {
      setIsLoadingBanks(false);
    }
  }, [user.id]);

  useEffect(() => {
    if (!isOpen) return;
    loadBankAccounts();
  }, [isOpen, loadBankAccounts]);

  // ------------------------------------------------------------------
  // Plan de pagos: lo PIDE al backend, no lo calcula.
  //
  // Antes esta PWA aplicaba su propia formula
  // (`amount * rate * (weeks/4)`) mientras la base de datos aplicaba otra
  // (`amount * (1 + rate)`). Con un plazo de 8 semanas el simulador
  // mostraba $13.38 y se cobraban $12.94: el prestatario veia una cuota
  // y le cobraban otra.
  //
  // Ahora la unica formula esta en `public.calculate_ubii_loan_terms()`,
  // en la base de datos, y la PWA solo la muestra.
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    setIsQuoting(true);

    apiService
      .getLoanQuote({ amount: selectedAmount, termWeeks })
      .then((q) => {
        if (!cancelled) setQuote(q);
      })
      .catch((err) => {
        if (!cancelled) {
          setQuote(null);
          setError(err.message || 'No se pudo calcular el plan de pagos.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsQuoting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedAmount, termWeeks]);

  const interestRate = quote?.interestRate ?? 0;
  const totalInterest = quote?.totalInterest ?? 0;
  const totalToPay = quote?.totalAmount ?? selectedAmount;
  const weeklyInstallment = quote?.weeklyInstallment ?? 0;

  const handleApply = async () => {
    if (bankAccounts.length === 0 || !selectedBankId) {
      setError('Debes registrar o seleccionar una cuenta bancaria o Pago Móvil para recibir el desembolso.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      await onSubmitLoan(selectedAmount, termWeeks, selectedBankId);
    } catch (err: any) {
      setError(err.message || 'Error al procesar la solicitud de crédito.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedAccount = bankAccounts.find((a) => a.id === selectedBankId);

  if (!isOpen) return null;

  const ratePercent = `${(interestRate * 100).toLocaleString('es-VE', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Simulador de crédito"
      subtitle={
        <>
          Cupo disponible: <span className="ubii-num font-semibold text-ubii-ink">{formatUSD(user.availableLimit)}</span>
        </>
      }
      icon={<Calculator className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-5">
        {/* Monto */}
        <div className="ubii-inset-box p-4">
          <label htmlFor="loan-amount" className="block text-meta font-semibold text-ubii-ink">
            ¿Cuánto dinero necesitas?
          </label>
          <p className="mt-1 text-figure ubii-num text-ubii-ink">
            {formatUSD(selectedAmount)} <span className="text-meta font-semibold text-ubii-muted">USD</span>
          </p>

          <input
            id="loan-amount"
            type="range"
            min={minAmount}
            max={maxAmount}
            step={10}
            value={selectedAmount}
            onChange={(e) => setSelectedAmount(Number(e.target.value))}
            aria-valuetext={`${formatUSD(selectedAmount)} USD`}
            className="mt-3 w-full h-2 rounded-full appearance-none bg-ubii-border accent-ubii-accent cursor-pointer"
          />
          <div className="mt-2 flex justify-between text-meta text-ubii-muted ubii-num">
            <span>Mínimo {formatUSD(minAmount)}</span>
            <span>Tope de tu nivel {formatUSD(maxAmount)}</span>
          </div>
        </div>

        {/* Plazo */}
        <div>
          <span id="loan-term-label" className="ubii-label">
            Plazo de devolución
          </span>
          <div role="group" aria-labelledby="loan-term-label" className="grid grid-cols-3 gap-2">
            {[2, 4, 8].map((weeks) => {
              const selected = termWeeks === weeks;
              return (
                <button
                  key={weeks}
                  type="button"
                  onClick={() => setTermWeeks(weeks)}
                  aria-pressed={selected}
                  className={`min-h-[52px] px-2 py-2 rounded-md border text-center transition-colors duration-150 ease-ubii ${
                    selected
                      ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                      : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                  }`}
                >
                  <span className="block text-body font-semibold">{weeks} semanas</span>
                  <span className="block text-meta text-ubii-muted">
                    {weeks === 4 ? 'Recomendado' : `${weeks / 2} quincenas`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cuenta de destino */}
        <div>
          <div className="flex items-center justify-between gap-3 mb-1.5">
            <span className="text-meta font-semibold text-ubii-ink">Cuenta de destino</span>
            {bankAccounts.length > 0 && (
              <button type="button" onClick={() => setIsAddBankOpen(true)} className="ubii-btn-ghost -mr-3 min-h-0 py-1">
                <Plus className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Otra cuenta</span>
              </button>
            )}
          </div>

          {isLoadingBanks ? (
            <div className="space-y-2" aria-live="polite">
              <span className="sr-only">Cargando cuentas bancarias registradas…</span>
              <div className="ubii-skeleton h-16" />
            </div>
          ) : bankAccounts.length === 0 ? (
            <div className="ubii-notice-warn flex-col">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                <div>
                  <p className="text-body font-semibold">No tienes una cuenta bancaria registrada</p>
                  <p className="text-meta mt-0.5">
                    Para liquidar tu crédito debes registrar una cuenta bancaria o Pago Móvil a tu nombre ({user.ci}).
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setIsAddBankOpen(true)} className="ubii-btn-secondary w-full">
                <Plus className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Registrar cuenta o Pago Móvil</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="p-3 rounded-md border border-ubii-border flex items-start gap-3">
                <span className="w-9 h-9 rounded-sm bg-ubii-inset flex items-center justify-center text-ubii-accent shrink-0">
                  {selectedAccount?.accountType === 'pago_movil' ? (
                    <Smartphone className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Building2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-body font-semibold text-ubii-ink">
                    {selectedAccount?.bankName} ({selectedAccount?.bankCode})
                  </p>
                  <p className="ubii-code text-meta text-ubii-muted break-all">
                    {selectedAccount?.accountType === 'pago_movil'
                      ? `Pago Móvil · ${selectedAccount.phone}`
                      : `Cuenta ·•••• ${selectedAccount?.accountNumber?.slice(-4)}`}
                  </p>
                  <span className="ubii-badge-ok mt-1.5">Verificada</span>
                </div>
              </div>

              {bankAccounts.length > 1 && (
                <div>
                  <label htmlFor="loan-bank-account" className="sr-only">
                    Cambiar cuenta de destino
                  </label>
                  <select
                    id="loan-bank-account"
                    value={selectedBankId}
                    onChange={(e) => setSelectedBankId(e.target.value)}
                    className="ubii-input"
                  >
                    {bankAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.bankName} -{' '}
                        {acc.accountType === 'pago_movil'
                          ? `Pago Móvil (${acc.phone})`
                          : `Cuenta (••••${acc.accountNumber?.slice(-4)})`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Desglose */}
        <dl className="divide-y divide-ubii-border border-y border-ubii-border text-meta">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-ubii-muted">Capital solicitado</dt>
            <dd className="ubii-num font-semibold text-ubii-ink">{formatUSD(selectedAmount)}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-ubii-muted">Tasa de interés</dt>
            <dd className="ubii-num font-semibold text-ubii-ink">
              {interestRate === 0 ? (
                <>
                  {ratePercent} <span className="text-ubii-ok">(beneficio del nivel Semilla)</span>
                </>
              ) : (
                <>{ratePercent} mensual</>
              )}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-ubii-muted">Interés total</dt>
            <dd className="ubii-num font-semibold text-ubii-ink">{formatUSD(totalInterest)}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-body font-semibold text-ubii-ink">Cuota semanal</dt>
            <dd className="ubii-num text-h2 text-ubii-ink">
              {formatUSD(weeklyInstallment)} <span className="text-meta font-normal text-ubii-muted">/ semana</span>
            </dd>
          </div>
        </dl>

        <p className="ubii-notice-info">
          <ShieldCheck className="w-4 h-4 text-ubii-accent shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          <span>
            {isQuoting
              ? 'Calculando el plan de pagos…'
              : 'El dinero se transfiere a tu cuenta registrada en bolívares, a la tasa oficial BCV.'}
          </span>
        </p>

        {error && (
          <p role="alert" className="ubii-notice-danger">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}

        <button
          type="button"
          onClick={handleApply}
          disabled={isSubmitting || user.availableLimit <= 0 || bankAccounts.length === 0}
          className="ubii-btn-primary w-full"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              <span>Enviando solicitud…</span>
            </>
          ) : bankAccounts.length === 0 ? (
            <span>Registra tu cuenta para solicitar</span>
          ) : (
            <span>Confirmar y solicitar desembolso</span>
          )}
        </button>

        {/* Embedded Add Bank Account Modal */}
        <BankAccountModal
          isOpen={isAddBankOpen}
          onClose={() => setIsAddBankOpen(false)}
          user={user}
          onSuccess={(newAcc) => {
            setBankAccounts((prev) => [newAcc, ...prev]);
            setSelectedBankId(newAcc.id);
            setError(null);
          }}
        />
      </div>
    </ModalShell>
  );
};
