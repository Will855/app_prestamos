import React, { useState, useEffect } from 'react';
import {
  ExternalLink,
  QrCode,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  ShieldCheck,
  RefreshCw,
  Smartphone,
  Coins,
  Loader2,
} from 'lucide-react';
import QRCode from 'qrcode';
import { ModalShell } from './ui/ModalShell';
import { fireConfetti } from '../utils/celebration';
import { formatUSD } from '../utils/format';
import { apiService } from '../services/apiService';
import { UserCreditProfile, Installment } from '../types';

interface BinancePayModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserCreditProfile;
  installment?: Installment | null;
  onPaymentSuccess?: (orderId: string, amount: number) => void;
  onPayoutSuccess?: (payoutId: string, amount: number) => void;
}

export const BinancePayModal: React.FC<BinancePayModalProps> = ({
  isOpen,
  onClose,
  user,
  installment,
  onPaymentSuccess,
  onPayoutSuccess,
}) => {
  const [mode, setMode] = useState<'pay' | 'withdraw'>('pay');

  // Pay state
  const [payAmount, setPayAmount] = useState<string>(
    installment ? installment.amount.toFixed(2) : '15.00'
  );
  const [isCreatingOrder, setIsCreatingOrder] = useState<boolean>(false);
  const [binanceOrder, setBinanceOrder] = useState<any | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<boolean>(false);

  // Withdraw state
  const [recipientType, setRecipientType] = useState<'UID' | 'PAY_ID' | 'EMAIL'>('PAY_ID');
  const [recipientValue, setRecipientValue] = useState<string>('');
  const [withdrawAmount, setWithdrawAmount] = useState<string>('');
  const [isWithdrawing, setIsWithdrawing] = useState<boolean>(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawSuccess, setWithdrawSuccess] = useState<any | null>(null);

  // IGTF Calculation
  const parsedPayAmount = parseFloat(payAmount) || 0;
  const igtfFee = Number((parsedPayAmount * 0.03).toFixed(2));
  const totalWithIgtf = Number((parsedPayAmount + igtfFee).toFixed(2));

  // Generate Binance Pay Order
  const handleCreateOrder = async () => {
    if (parsedPayAmount <= 0) return;
    setIsCreatingOrder(true);
    setPayError(null);

    try {
      const order = await apiService.createBinanceOrder({
        amount: totalWithIgtf,
        currency: 'USDT',
        description: installment
          ? `Pago Cuota #${installment.number} Ubii Lending`
          : 'Abono / Recarga Ubii Lending',
        profileId: user.id,
        installmentId: installment?.id,
      });

      setBinanceOrder(order);

      // Generate visual QR code for the Binance checkout url
      // Fondo blanco y margen amplio: el lector de Binance necesita contraste.
      const qrUrl = await QRCode.toDataURL(order.qrContent, {
        width: 240,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
      });
      setQrDataUrl(qrUrl);
    } catch (err: any) {
      setPayError(err.message || 'Error al conectar con Binance Pay.');
    } finally {
      setIsCreatingOrder(false);
    }
  };

  // Simulate or verify Binance Pay payment with backend reconciliation check
  const handleVerifyPayment = async () => {
    setIsVerifying(true);
    setPayError(null);

    try {
      if (binanceOrder?.orderId) {
        const statusRes = await apiService.getBinanceOrderStatus(binanceOrder.orderId);
        if (statusRes && statusRes.status === 'PAID') {
          setPaySuccess(true);
          fireConfetti({ particleCount: 70, spread: 60 });
          if (onPaymentSuccess) {
            onPaymentSuccess(binanceOrder.orderId, parsedPayAmount);
          }
          return;
        }
        setPayError(
          `El pago aun figura como "${statusRes?.status || 'PENDING'}" en el servidor. Completa el pago en Binance y vuelve a verificar.`
        );
        return;
      }

      setPayError('No hay una orden activa de Binance Pay para verificar.');
    } catch (err: any) {
      setPayError(err?.message || 'No se pudo consultar la confirmacion del pago en Binance Pay.');
    } finally {
      setIsVerifying(false);
    }
  };

  // Execute Withdrawal / Payout
  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(withdrawAmount) || 0;
    if (amount <= 0 || !recipientValue.trim() || !user.id) return;

    if (amount > Number(user.walletBalance ?? 0)) {
      setWithdrawError(`El monto excede tu saldo de billetera de ${formatUSD(user.walletBalance ?? 0)} USD.`);
      return;
    }

    setIsWithdrawing(true);
    setWithdrawError(null);

    try {
      const result = await apiService.binancePayout({
        profileId: user.id,
        recipientType,
        recipientValue: recipientValue.trim(),
        amount,
        note: 'Retiro de cupo hacia Binance Pay',
      });

      setWithdrawSuccess(result);
      fireConfetti({ particleCount: 70, spread: 50 });
      if (onPayoutSuccess) {
        onPayoutSuccess(result.payoutId, amount);
      }
    } catch (err: any) {
      setWithdrawError(err.message || 'Error al procesar retiro Binance Pay.');
    } finally {
      setIsWithdrawing(false);
    }
  };

  const handleClose = () => {
    setBinanceOrder(null);
    setQrDataUrl('');
    setPaySuccess(false);
    setWithdrawSuccess(null);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      title="Binance Pay (USDT)"
      subtitle="Pago de cuotas desde tu cuenta de Binance"
      icon={<Coins className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-4">
        {/* Pestanas */}
        <div role="tablist" aria-label="Operación" className="flex border-b border-ubii-border">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'pay'}
            onClick={() => {
              setMode('pay');
              setBinanceOrder(null);
            }}
            className={`flex-1 min-h-[44px] px-3 -mb-px border-b-2 text-body transition-colors duration-150 ease-ubii ${
              mode === 'pay'
                ? 'border-ubii-accent text-ubii-accent font-semibold'
                : 'border-transparent text-ubii-muted hover:text-ubii-ink'
            }`}
          >
            Pagar o recargar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'withdraw'}
            onClick={() => setMode('withdraw')}
            className={`flex-1 min-h-[44px] px-3 -mb-px border-b-2 text-body transition-colors duration-150 ease-ubii ${
              mode === 'withdraw'
                ? 'border-ubii-accent text-ubii-accent font-semibold'
                : 'border-transparent text-ubii-muted hover:text-ubii-ink'
            }`}
          >
            Retirar a Binance
          </button>
        </div>

        {/* MODO: PAGAR */}
        {mode === 'pay' && (
          <div>
            {paySuccess ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-sm bg-ubii-ok-bg text-ubii-ok flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-h2 text-ubii-ink">Pago confirmado</h3>
                    <p className="text-meta text-ubii-muted mt-0.5">
                      Se acreditaron <span className="ubii-num font-semibold text-ubii-ink">{formatUSD(totalWithIgtf)} USDT</span>{' '}
                      a tu cuenta de Ubii.
                    </p>
                  </div>
                </div>
                <button type="button" onClick={handleClose} className="ubii-btn-primary w-full">
                  Entendido
                </button>
              </div>
            ) : !binanceOrder ? (
              <div className="space-y-4">
                <div>
                  <label htmlFor="binance-pay-amount" className="ubii-label">
                    Monto en USDT
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-body font-semibold text-ubii-muted">
                      $
                    </span>
                    <input
                      id="binance-pay-amount"
                      name="amount"
                      type="number"
                      inputMode="decimal"
                      autoComplete="off"
                      step="0.01"
                      min="1"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="ubii-input pl-7 pr-16 ubii-num"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-meta font-semibold text-ubii-muted">
                      USDT
                    </span>
                  </div>
                </div>

                <dl className="divide-y divide-ubii-border border-y border-ubii-border text-meta">
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-ubii-muted">Monto base</dt>
                    <dd className="ubii-num font-semibold text-ubii-ink">{formatUSD(parsedPayAmount)} USDT</dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-ubii-muted">IGTF divisas (3%)</dt>
                    <dd className="ubii-num font-semibold text-ubii-warn">+{formatUSD(igtfFee)} USDT</dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-body font-semibold text-ubii-ink">Total a pagar en Binance</dt>
                    <dd className="ubii-num text-h2 text-ubii-ink">{formatUSD(totalWithIgtf)} USDT</dd>
                  </div>
                </dl>

                {payError && (
                  <p role="alert" className="ubii-notice-danger">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{payError}</span>
                  </p>
                )}

                <button
                  type="button"
                  onClick={handleCreateOrder}
                  disabled={isCreatingOrder || parsedPayAmount <= 0}
                  className="ubii-btn-primary w-full"
                >
                  {isCreatingOrder ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                      <span>Generando orden…</span>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                      <span>Generar código QR de pago</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="mx-auto w-fit p-4 rounded-md bg-white border border-ubii-border">
                  {qrDataUrl && (
                    <img src={qrDataUrl} alt="Código QR de Binance Pay" width={240} height={240} className="w-[240px] h-[240px]" />
                  )}
                </div>

                <div className="text-center">
                  <p className="text-meta text-ubii-muted">Orden de Binance Pay activa</p>
                  <p className="text-figure ubii-num text-ubii-ink mt-0.5">{formatUSD(binanceOrder.amount)} USDT</p>
                  <p className="ubii-code text-meta text-ubii-muted mt-1 break-all">Prepay ID: {binanceOrder.prepayId}</p>
                </div>

                <a
                  href={binanceOrder.deepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="ubii-btn-primary w-full"
                >
                  <Smartphone className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  <span>Abrir la app de Binance</span>
                  <ExternalLink className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </a>

                {payError && (
                  <p role="alert" className="ubii-notice-danger">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{payError}</span>
                  </p>
                )}

                <button
                  type="button"
                  onClick={handleVerifyPayment}
                  disabled={isVerifying}
                  className="ubii-btn-secondary w-full"
                >
                  {isVerifying ? (
                    <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-ubii-ok" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span>{isVerifying ? 'Verificando con Binance…' : 'Ya pagué, verificar estado'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* MODO: RETIRAR */}
        {mode === 'withdraw' && (
          <div>
            {withdrawSuccess ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-sm bg-ubii-ok-bg text-ubii-ok flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-h2 text-ubii-ink">Retiro enviado</h3>
                    <p className="text-meta text-ubii-muted mt-0.5">
                      Se enviaron{' '}
                      <span className="ubii-num font-semibold text-ubii-ink">{formatUSD(withdrawSuccess.amount)} USDT</span>{' '}
                      a tu cuenta de Binance.
                    </p>
                  </div>
                </div>

                <dl className="divide-y divide-ubii-border border-y border-ubii-border text-meta">
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-ubii-muted">Destino</dt>
                    <dd className="font-semibold text-ubii-ink text-right break-all">
                      {withdrawSuccess.recipientType}: {withdrawSuccess.recipientValue}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-ubii-muted">ID de operación</dt>
                    <dd className="ubii-code font-semibold text-ubii-ink break-all">{withdrawSuccess.payoutId}</dd>
                  </div>
                </dl>

                <button type="button" onClick={handleClose} className="ubii-btn-primary w-full">
                  Cerrar
                </button>
              </div>
            ) : (
              <form onSubmit={handleWithdraw} className="space-y-4">
                <div className="ubii-inset-box p-3 flex items-center justify-between gap-3 text-meta">
                  <span className="text-ubii-muted">Saldo de billetera</span>
                  <span className="ubii-num text-body font-semibold text-ubii-ink">
                    {formatUSD(user.walletBalance ?? 0)} USD
                  </span>
                </div>

                <div>
                  <span id="binance-recipient-type" className="ubii-label">
                    Tipo de identificador de Binance
                  </span>
                  <div role="group" aria-labelledby="binance-recipient-type" className="grid grid-cols-3 gap-2">
                    {(['PAY_ID', 'UID', 'EMAIL'] as const).map((t) => {
                      const selected = recipientType === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setRecipientType(t)}
                          aria-pressed={selected}
                          className={`min-h-[44px] px-2 rounded-md border text-meta font-semibold transition-colors duration-150 ease-ubii ${
                            selected
                              ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                              : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                          }`}
                        >
                          {t === 'PAY_ID' ? 'Pay ID' : t === 'UID' ? 'UID' : 'Correo'}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="binance-recipient-value" className="ubii-label">
                    {recipientType === 'PAY_ID'
                      ? 'Binance Pay ID (8 a 9 dígitos)'
                      : recipientType === 'UID'
                      ? 'Binance User ID (UID)'
                      : 'Correo de Binance'}
                  </label>
                  <input
                    id="binance-recipient-value"
                    name="recipient"
                    type={recipientType === 'EMAIL' ? 'email' : 'text'}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={recipientType === 'EMAIL' ? 'usuario@binance.com' : '284910284'}
                    value={recipientValue}
                    onChange={(e) => setRecipientValue(e.target.value)}
                    required
                    className="ubii-input"
                  />
                </div>

                <div>
                  <label htmlFor="binance-withdraw-amount" className="ubii-label">
                    Monto a retirar (USDT)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-body font-semibold text-ubii-muted">
                      $
                    </span>
                    <input
                      id="binance-withdraw-amount"
                      name="amount"
                      type="number"
                      inputMode="decimal"
                      autoComplete="off"
                      step="0.01"
                      min="1"
                      max={user.availableLimit}
                      placeholder="0,00"
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value)}
                      required
                      className="ubii-input pl-7 pr-16 ubii-num"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-meta font-semibold text-ubii-muted">
                      USDT
                    </span>
                  </div>
                </div>

                {withdrawError && (
                  <p role="alert" className="ubii-notice-danger">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                    <span>{withdrawError}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isWithdrawing || !recipientValue.trim() || !withdrawAmount}
                  className="ubii-btn-primary w-full"
                >
                  {isWithdrawing ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                      <span>Enviando…</span>
                    </>
                  ) : (
                    <>
                      <ArrowUpRight className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                      <span>Retirar fondos a Binance</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
};
