import React, { useState } from 'react';
import { X, Send, Search, CheckCircle2, AlertCircle, ArrowRight, Sparkles, User, RefreshCw } from 'lucide-react';
import confetti from 'canvas-confetti';
import { apiService, P2PRecipient } from '../services/apiService';
import { UserCreditProfile } from '../types';

interface P2PTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserCreditProfile;
  bcvRate: number;
  onTransferSuccess: (amount: number, recipientName: string) => void;
}

export const P2PTransferModal: React.FC<P2PTransferModalProps> = ({
  isOpen,
  onClose,
  user,
  bcvRate,
  onTransferSuccess,
}) => {

  const [identifier, setIdentifier] = useState('');
  const [recipient, setRecipient] = useState<P2PRecipient | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [amountUSD, setAmountUSD] = useState('');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferSuccess, setTransferSuccess] = useState<any | null>(null);

  // Search recipient
  const handleSearch = async () => {
    if (!identifier.trim()) return;
    setIsSearching(true);
    setSearchError(null);
    setRecipient(null);

    try {
      const found = await apiService.lookupP2pRecipient(identifier);
      if (found) {
        if (found.id === user.id) {
          setSearchError('No puedes enviarte transferencias a ti mismo.');
          setRecipient(null);
        } else {
          setRecipient(found);
        }
      }
    } catch (err: any) {
      setSearchError(err.message || 'Beneficiario no encontrado en Ubii.');
    } finally {
      setIsSearching(false);
    }
  };

  const tierMaxLimit =
    user.tier === 'platino'
      ? 3000
      : user.tier === 'oro'
      ? 1000
      : user.tier === 'plata'
      ? 300
      : 100;

  const walletBalance = Number(user.walletBalance ?? 0);
  const parsedAmount = parseFloat(amountUSD) || 0;
  const amountVES = parsedAmount * bcvRate;
  const isAmountValid =
    parsedAmount > 0 &&
    parsedAmount <= walletBalance &&
    parsedAmount <= tierMaxLimit;

  // Execute atomic transfer
  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipient || !isAmountValid || !user.id) return;

    setIsSubmitting(true);
    setTransferError(null);

    const idempotencyKey = `idemp-${user.id.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

    try {
      const result = await apiService.transferP2p({
        senderProfileId: user.id,
        recipientProfileId: recipient.id,
        amountUSD: parsedAmount,
        note: note.trim() || undefined,
        idempotencyKey,
      });

      confetti({
        particleCount: 80,
        spread: 60,
        origin: { y: 0.6 },
      });

      setTransferSuccess(result);
      onTransferSuccess(parsedAmount, recipient.fullName);
    } catch (err: any) {
      setTransferError(err.message || 'Error al procesar la transferencia P2P.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setIdentifier('');
    setRecipient(null);
    setAmountUSD('');
    setNote('');
    setSearchError(null);
    setTransferError(null);
    setTransferSuccess(null);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-ubii-purple to-ubii-cyan p-0.5">
              <div className="w-full h-full bg-ubii-card rounded-xl flex items-center justify-center">
                <Send className="w-4 h-4 text-ubii-cyan" />
              </div>
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Transferencias P2P</h2>
              <span className="text-[11px] text-slate-400">Envío instantáneo sin comisiones</span>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {transferSuccess ? (
          <div className="space-y-4 py-4 text-center animate-fade-in">
            <div className="w-16 h-16 rounded-full bg-ubii-emerald/20 text-ubii-emerald mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-9 h-9" />
            </div>

            <div>
              <span className="text-xs uppercase font-extrabold text-ubii-emerald tracking-wider">¡Transferencia Exitosa!</span>
              <h3 className="text-2xl font-black text-white mt-1">
                ${Number(transferSuccess.amountUSD ?? transferSuccess.amountUsd ?? parsedAmount).toFixed(2)} USD
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Bs. {Number(transferSuccess.amountVES ?? transferSuccess.amountVes ?? (parsedAmount * bcvRate)).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-ubii-cardElevated border border-white/5 text-left text-xs space-y-2">
              <div className="flex justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">Beneficiario:</span>
                <span className="font-bold text-white">{transferSuccess.recipient?.name || recipient?.fullName}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">Referencia:</span>
                <span className="font-mono text-ubii-cyan">{transferSuccess.transferRef || transferSuccess.transferNumber}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">Tasa BCV Aplicada:</span>
                <span className="font-semibold text-white">Bs. {bcvRate.toFixed(2)} / USD</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-400">Disponibilidad:</span>
                <span className="text-ubii-emerald font-bold">Inmediata</span>
              </div>
            </div>

            <button
              onClick={handleClose}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-sm hover:opacity-95 transition"
            >
              Listo
            </button>
          </div>
        ) : (
          <form onSubmit={handleTransfer} className="space-y-4">
            {/* Balance banner */}
            <div className="p-3.5 rounded-2xl bg-ubii-cardElevated border border-white/5 flex items-center justify-between">
              <div>
                <span className="text-[11px] text-slate-400 block">Cupo Disponible para Transferir:</span>
                <span className="text-base font-extrabold text-ubii-cyan">
                  ${user.availableLimit.toFixed(2)} USD
                </span>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-slate-400 block">Tasa Oficial BCV:</span>
                <span className="text-xs font-bold text-slate-200">
                  Bs. {bcvRate.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Recipient Lookup */}
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5">
                Buscar Destinatario
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    placeholder="Cédula, Teléfono o Correo..."
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleSearch())}
                    className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-xs font-medium focus:outline-none focus:border-ubii-cyan transition"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSearch}
                  disabled={isSearching || !identifier.trim()}
                  className="px-4 py-3 rounded-2xl bg-ubii-purple/20 border border-ubii-purple/40 text-ubii-purpleLight font-bold text-xs hover:bg-ubii-purple/30 disabled:opacity-40 transition flex items-center gap-1.5"
                >
                  {isSearching ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>Buscar</span>
                </button>
              </div>

              {searchError && (
                <p className="text-[11px] text-rose-400 mt-1.5 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> {searchError}
                </p>
              )}
            </div>

            {/* Recipient Visual Confirmation Card */}
            {recipient && (
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-ubii-cardElevated to-[#1A2536] border border-ubii-cyan/30 animate-fade-in flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-ubii-purple to-ubii-cyan p-0.5">
                    <div className="w-full h-full bg-[#0B0E14] rounded-xl flex items-center justify-center font-bold text-sm text-white">
                      {recipient.fullName.slice(0, 2).toUpperCase()}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-white text-xs">{recipient.fullName}</span>
                      {recipient.isVerified && (
                        <span title="Identidad Verificada">
                          <CheckCircle2 className="w-3.5 h-3.5 text-ubii-emerald fill-ubii-emerald/20" />
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400 block">{recipient.cedula} • {recipient.phone}</span>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-bold border border-emerald-500/20">
                  Verificado
                </span>
              </div>
            )}

            {/* Amount input */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-300">
                  Monto a Transferir
                </label>
                <button
                  type="button"
                  onClick={() => setAmountUSD(walletBalance.toString())}
                  className="text-[10px] font-bold text-ubii-cyan hover:underline"
                >
                  Transferir Billetera (${walletBalance.toFixed(2)})
                </button>
              </div>

              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.1"
                  max={walletBalance}
                  placeholder="0.00"
                  value={amountUSD}
                  onChange={(e) => setAmountUSD(e.target.value)}
                  className="w-full pl-8 pr-16 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-sm font-bold focus:outline-none focus:border-ubii-cyan transition"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">USD</span>
              </div>

              {/* Real-time bimonetary conversion */}
              {parsedAmount > 0 && (
                <div className="mt-2 p-2.5 rounded-xl bg-slate-900/60 border border-white/5 text-[11px] text-slate-300 flex items-center justify-between">
                  <span>Equivalente en Bolívares:</span>
                  <span className="font-extrabold text-white">
                    Bs. {amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}
            </div>

            {/* Note input */}
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5">
                Motivo o Mensaje (Opcional)
              </label>
              <input
                type="text"
                placeholder="Ej: Pago almuerzo, abono cuota..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={80}
                className="w-full px-4 py-2.5 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-xs focus:outline-none focus:border-ubii-cyan transition"
              />
            </div>

            {transferError && (
              <p className="text-[11px] text-rose-400 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" /> {transferError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting || !recipient || !isAmountValid}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-sm hover:opacity-95 active:scale-[0.98] transition flex items-center justify-center gap-2 shadow-xl shadow-cyan-900/20 disabled:opacity-40"
            >
              {isSubmitting ? (
                <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <Send className="w-4 h-4 fill-black" />
                  <span>Transferir ${parsedAmount > 0 ? parsedAmount.toFixed(2) : '0.00'} USD al Instante</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
