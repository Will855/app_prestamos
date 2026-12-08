import React, { useState } from 'react';
import { Send, Search, CheckCircle2, AlertCircle, RefreshCw, Loader2 } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { fireConfetti } from '../utils/celebration';
import { formatUSD, formatVES } from '../utils/format';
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

      fireConfetti({ particleCount: 70, spread: 60 });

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

  const transferredUSD = Number(
    transferSuccess?.amountUSD ?? transferSuccess?.amountUsd ?? parsedAmount
  );
  const transferredVES = Number(
    transferSuccess?.amountVES ?? transferSuccess?.amountVes ?? parsedAmount * bcvRate
  );

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      title="Transferencias P2P"
      subtitle="Envío entre cuentas Ubii sin comisión"
      icon={<Send className="w-5 h-5" strokeWidth={1.75} />}
    >
      {transferSuccess ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-sm bg-ubii-ok-bg text-ubii-ok flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-h2 text-ubii-ink">Transferencia enviada</h3>
              <p className="text-figure ubii-num text-ubii-ink mt-1">{formatUSD(transferredUSD)}</p>
              <p className="text-meta ubii-num text-ubii-muted">{formatVES(transferredVES)}</p>
            </div>
          </div>

          <dl className="divide-y divide-ubii-border border-y border-ubii-border text-meta">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Beneficiario</dt>
              <dd className="font-semibold text-ubii-ink text-right">
                {transferSuccess.recipient?.name || recipient?.fullName}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Referencia</dt>
              <dd className="ubii-code font-semibold text-ubii-ink">
                {transferSuccess.transferRef || transferSuccess.transferNumber}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Tasa BCV aplicada</dt>
              <dd className="ubii-num font-semibold text-ubii-ink">{formatVES(bcvRate)} / USD</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Disponibilidad</dt>
              <dd className="font-semibold text-ubii-ok">Inmediata</dd>
            </div>
          </dl>

          <button type="button" onClick={handleClose} className="ubii-btn-primary w-full">
            Listo
          </button>
        </div>
      ) : (
        <form onSubmit={handleTransfer} className="space-y-4">
          <div className="ubii-inset-box p-3 flex items-center justify-between gap-3 text-meta">
            <div>
              <span className="block text-ubii-muted">Billetera disponible</span>
              <span className="ubii-num text-body font-semibold text-ubii-ink">{formatUSD(walletBalance)}</span>
            </div>
            <div className="text-right">
              <span className="block text-ubii-muted">Tasa oficial BCV</span>
              <span className="ubii-num text-body font-semibold text-ubii-ink">{formatVES(bcvRate)}</span>
            </div>
          </div>

          {/* Buscar destinatario */}
          <div>
            <label htmlFor="p2p-identifier" className="ubii-label">
              Buscar destinatario
            </label>
            <div className="flex gap-2">
              <input
                id="p2p-identifier"
                name="recipient"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="Cédula, teléfono o correo"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleSearch())}
                className="ubii-input"
              />
              <button
                type="button"
                onClick={handleSearch}
                disabled={isSearching || !identifier.trim()}
                className="ubii-btn-secondary shrink-0"
              >
                {isSearching ? (
                  <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                )}
                <span>Buscar</span>
              </button>
            </div>

            {searchError && (
              <p role="alert" className="mt-2 text-meta text-ubii-danger flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" /> {searchError}
              </p>
            )}
          </div>

          {recipient && (
            <div className="p-3 rounded-md border border-ubii-border flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-10 h-10 rounded-full bg-ubii-inset border border-ubii-border flex items-center justify-center text-meta font-semibold text-ubii-ink shrink-0"
                  aria-hidden="true"
                >
                  {recipient.fullName.slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="text-body font-semibold text-ubii-ink truncate">{recipient.fullName}</p>
                  <p className="text-meta text-ubii-muted truncate">
                    <span className="ubii-code">{recipient.cedula}</span> · {recipient.phone}
                  </p>
                </div>
              </div>
              {recipient.isVerified && <span className="ubii-badge-ok shrink-0">Verificado</span>}
            </div>
          )}

          {/* Monto */}
          <div>
            <div className="flex items-center justify-between gap-3 mb-1.5">
              <label htmlFor="p2p-amount" className="text-meta font-semibold text-ubii-ink">
                Monto a transferir
              </label>
              <button
                type="button"
                onClick={() => setAmountUSD(walletBalance.toString())}
                className="ubii-btn-ghost -mr-3 min-h-0 py-1"
              >
                <span className="ubii-num">Usar toda la billetera ({formatUSD(walletBalance)})</span>
              </button>
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-body font-semibold text-ubii-muted">
                $
              </span>
              <input
                id="p2p-amount"
                name="amount"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                step="0.01"
                min="0.1"
                max={walletBalance}
                placeholder="0,00"
                value={amountUSD}
                onChange={(e) => setAmountUSD(e.target.value)}
                className="ubii-input pl-7 pr-14 ubii-num"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-meta font-semibold text-ubii-muted">
                USD
              </span>
            </div>

            {parsedAmount > 0 && (
              <p className="mt-2 flex items-center justify-between text-meta text-ubii-muted">
                <span>Equivalente en bolívares</span>
                <span className="ubii-num font-semibold text-ubii-ink">{formatVES(amountVES)}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="p2p-note" className="ubii-label">
              Motivo o mensaje (opcional)
            </label>
            <input
              id="p2p-note"
              name="note"
              type="text"
              autoComplete="off"
              placeholder="Pago de almuerzo, abono de cuota…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={80}
              className="ubii-input"
            />
          </div>

          {transferError && (
            <p role="alert" className="ubii-notice-danger">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{transferError}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !recipient || !isAmountValid}
            className="ubii-btn-primary w-full"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                <span>Enviando…</span>
              </>
            ) : (
              <span className="ubii-num">Transferir {formatUSD(parsedAmount)}</span>
            )}
          </button>
        </form>
      )}
    </ModalShell>
  );
};
