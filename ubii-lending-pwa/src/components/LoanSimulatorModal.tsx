import React, { useState, useEffect, useCallback } from 'react';
import { X, Zap, ShieldCheck, Check, Sparkles, AlertCircle, Building2, Plus, Smartphone } from 'lucide-react';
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

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        {/* Handle for bottom sheet on mobile */}
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-ubii-purple/20 flex items-center justify-center text-ubii-purpleLight">
              <Zap className="w-4 h-4 fill-ubii-purple" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Simulador de Crédito</h2>
              <span className="text-xs text-slate-400">Cupo disponible: ${user.availableLimit.toFixed(2)}</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Selected Amount Display */}
        <div className="p-5 rounded-2xl bg-ubii-cardElevated border border-white/5 text-center mb-5">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">
            ¿Cuánto dinero necesitas?
          </span>
          <div className="flex items-baseline justify-center gap-1">
            <span className="text-2xl font-bold text-ubii-cyan">$</span>
            <span className="text-4xl font-extrabold text-white tracking-tight">{selectedAmount}</span>
            <span className="text-xs font-semibold text-slate-400">USD</span>
          </div>

          {/* Slider */}
          <div className="mt-5 px-2">
            <input
              type="range"
              min={minAmount}
              max={maxAmount}
              step={10}
              value={selectedAmount}
              onChange={(e) => setSelectedAmount(Number(e.target.value))}
              className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-ubii-cyan focus:outline-none"
            />
            <div className="flex justify-between text-[11px] font-semibold text-slate-400 mt-2">
              <span>Min: ${minAmount}</span>
              <span className="text-ubii-cyan">Tope de tu Nivel: ${maxAmount}</span>
            </div>
          </div>
        </div>

        {/* Term Selector */}
        <div className="mb-5">
          <label className="text-xs font-bold text-slate-400 uppercase tracking-wider block mb-2">
            Plazo de Devolución
          </label>
          <div className="grid grid-cols-3 gap-2">
            {[2, 4, 8].map((weeks) => (
              <button
                key={weeks}
                type="button"
                onClick={() => setTermWeeks(weeks)}
                className={`py-2.5 px-2 rounded-2xl border text-center transition-all ${
                  termWeeks === weeks
                    ? 'bg-ubii-purple/20 border-ubii-purple text-white font-bold shadow-ubii-purple'
                    : 'bg-ubii-cardElevated border-white/5 text-slate-400 font-medium hover:border-slate-600'
                }`}
              >
                <span className="text-xs block">{weeks} Semanas</span>
                <span className="text-[10px] text-ubii-cyan block mt-0.5">
                  {weeks === 4 ? 'Recomendado' : `${weeks / 2} quincenas`}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* REAL BANK ACCOUNT DESTINATION SECTION */}
        <div className="mb-5">
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-ubii-cyan" />
              <span>Cuenta de Destino (Desembolso)</span>
            </label>
            {bankAccounts.length > 0 && (
              <button
                type="button"
                onClick={() => setIsAddBankOpen(true)}
                className="text-[11px] text-ubii-cyan hover:underline font-bold flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Otra cuenta
              </button>
            )}
          </div>

          {isLoadingBanks ? (
            <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/5 text-center text-xs text-slate-400 animate-pulse">
              Cargando cuentas bancarias registradas...
            </div>
          ) : bankAccounts.length === 0 ? (
            /* Warning banner when user has not registered their bank */
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <span className="font-bold block">No tienes una cuenta bancaria registrada</span>
                  <span className="text-[11px] text-amber-200/80 leading-snug block mt-0.5">
                    Por regulación bancaria SUDEBAN, para liquidar tu crédito debes registrar una cuenta bancaria o Pago Móvil a tu nombre ({user.ci}).
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddBankOpen(true)}
                className="w-full py-2.5 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-bold transition flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Registrar Cuenta Bancaria o Pago Móvil Ahora</span>
              </button>
            </div>
          ) : (
            /* Card showing selected bank destination */
            <div className="space-y-2">
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-ubii-cardElevated to-slate-900 border border-ubii-cyan/30 text-xs flex items-center justify-between shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-ubii-cyan/10 flex items-center justify-center text-ubii-cyan border border-ubii-cyan/20">
                    {selectedAccount?.accountType === 'pago_movil' ? (
                      <Smartphone className="w-4 h-4" />
                    ) : (
                      <Building2 className="w-4 h-4" />
                    )}
                  </div>
                  <div>
                    <span className="font-bold text-white block">
                      {selectedAccount?.bankName} ({selectedAccount?.bankCode})
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {selectedAccount?.accountType === 'pago_movil'
                        ? `Pago Móvil: ${selectedAccount.phone}`
                        : `Cuenta: •••• ${selectedAccount?.accountNumber?.slice(-4)}`}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="text-[10px] text-emerald-400 font-bold uppercase">Verificada</span>
                </div>
              </div>

              {bankAccounts.length > 1 && (
                <select
                  value={selectedBankId}
                  onChange={(e) => setSelectedBankId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 text-xs focus:outline-none focus:border-ubii-cyan"
                >
                  {bankAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.bankName} - {acc.accountType === 'pago_movil' ? `Pago Móvil (${acc.phone})` : `Cuenta (••••${acc.accountNumber?.slice(-4)})`}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {/* Detailed Breakdown */}
        <div className="p-4 rounded-2xl bg-slate-900/60 border border-white/5 space-y-2 mb-5 text-xs">
          <div className="flex justify-between text-slate-400">
            <span>Capital Solicitado:</span>
            <span className="text-white font-semibold">${selectedAmount.toFixed(2)} USD</span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Tasa de Interés:</span>
            <span className="text-white font-semibold flex items-center gap-1">
              {interestRate === 0 ? (
                <span className="text-emerald-400 font-bold">0.0% (Beneficio Semilla 🎉)</span>
              ) : (
                <span>{(interestRate * 100).toFixed(1)}% mensual ({user.tierName})</span>
              )}
            </span>
          </div>
          <div className="flex justify-between text-slate-400">
            <span>Interés Total:</span>
            <span className="text-white font-semibold">${totalInterest.toFixed(2)} USD</span>
          </div>
          <div className="pt-2 border-t border-white/10 flex justify-between items-baseline">
            <span className="text-slate-300 font-bold">Cuota Semanal:</span>
            <span className="text-base font-extrabold text-ubii-cyan">
              ${weeklyInstallment.toFixed(2)} <span className="text-[10px] text-slate-400 font-normal">/ sem</span>
            </span>
          </div>
        </div>

        {/* Trust Badge */}
        <div className="flex items-center gap-2 text-xs text-slate-400 mb-4 bg-ubii-cardElevated p-3 rounded-xl border border-white/5">
          <ShieldCheck className="w-4 h-4 text-ubii-emerald flex-shrink-0" />
          <span>El dinero se transfiere directamente a tu banco registrado en Bolívares a la tasa oficial BCV.</span>
        </div>

        {error && (
          <div className="p-3 mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-400 flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Action Button */}
        <button
          onClick={handleApply}
          disabled={isSubmitting || user.availableLimit <= 0 || bankAccounts.length === 0}
          className="w-full py-4 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan hover:opacity-95 active:scale-[0.98] transition font-bold text-sm text-black flex items-center justify-center gap-2 shadow-ubii-cyan disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isSubmitting ? (
            <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
          ) : bankAccounts.length === 0 ? (
            <span>Registra tu cuenta bancaria para solicitar</span>
          ) : (
            <>
              <Sparkles className="w-4 h-4 fill-black" />
              <span>Confirmar y Desembolsar a Mi Banco</span>
            </>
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
    </div>
  );
};
