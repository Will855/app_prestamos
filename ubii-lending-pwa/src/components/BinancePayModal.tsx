import React, { useState, useEffect } from 'react';
import { X, ExternalLink, QrCode, CheckCircle2, AlertCircle, ArrowUpRight, ShieldCheck, RefreshCw, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import confetti from 'canvas-confetti';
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
      const qrUrl = await QRCode.toDataURL(order.qrContent, {
        width: 260,
        margin: 1.5,
        color: {
          dark: '#000000',
          light: '#F3BA2F', // Binance yellow accent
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
          confetti({ particleCount: 80, spread: 60 });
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
      setWithdrawError(`El monto excede tu saldo de billetera de $${Number(user.walletBalance ?? 0).toFixed(2)} USD.`);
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
      confetti({ particleCount: 70, spread: 50 });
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
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F3BA2F]/20 border border-[#F3BA2F]/40 p-0.5 flex items-center justify-center">
              <span className="font-black text-[#F3BA2F] text-xs">BIN</span>
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Binance Pay (USDT)</h2>
              <span className="text-[11px] text-slate-400">Pagos cripto al instante sin gas fees</span>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode switcher: Pagar vs Retirar */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-ubii-cardElevated border border-white/5 mb-5 text-xs font-bold">
          <button
            type="button"
            onClick={() => { setMode('pay'); setBinanceOrder(null); }}
            className={`py-2 rounded-xl transition ${
              mode === 'pay'
                ? 'bg-[#F3BA2F] text-black font-extrabold shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Pagar / Recargar
          </button>
          <button
            type="button"
            onClick={() => setMode('withdraw')}
            className={`py-2 rounded-xl transition ${
              mode === 'withdraw'
                ? 'bg-[#F3BA2F] text-black font-extrabold shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Retirar a Binance
          </button>
        </div>

        {/* MODE: PAY WITH BINANCE */}
        {mode === 'pay' && (
          <div>
            {paySuccess ? (
              <div className="py-5 text-center space-y-3 animate-fade-in">
                <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <h3 className="text-xl font-black text-white">¡Pago Binance Pay Confirmado!</h3>
                <p className="text-xs text-slate-400">
                  Tu cuota/recarga de <strong className="text-white">${totalWithIgtf.toFixed(2)} USDT</strong> ha sido acreditada exitosamente.
                </p>
                <button
                  onClick={handleClose}
                  className="w-full py-3.5 mt-4 rounded-2xl bg-[#F3BA2F] text-black font-black text-xs hover:opacity-95 transition"
                >
                  Entendido
                </button>
              </div>
            ) : !binanceOrder ? (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">
                    Monto en USDT
                  </label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="w-full pl-8 pr-16 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white font-bold text-sm focus:outline-none focus:border-[#F3BA2F] transition"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black text-[#F3BA2F]">USDT</span>
                  </div>
                </div>

                {/* IGTF Breakdown */}
                <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-white/5 text-xs space-y-1.5">
                  <div className="flex justify-between text-slate-400">
                    <span>Monto Base:</span>
                    <span className="font-semibold text-white">${parsedPayAmount.toFixed(2)} USDT</span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>IGTF Divisas (3%):</span>
                    <span className="font-semibold text-amber-400">+${igtfFee.toFixed(2)} USDT</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-white/5 font-bold">
                    <span className="text-white">Total a Pagar en Binance:</span>
                    <span className="text-emerald-400 text-sm">${totalWithIgtf.toFixed(2)} USDT</span>
                  </div>
                </div>

                {payError && (
                  <p className="text-[11px] text-rose-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {payError}
                  </p>
                )}

                <button
                  type="button"
                  onClick={handleCreateOrder}
                  disabled={isCreatingOrder || parsedPayAmount <= 0}
                  className="w-full py-4 rounded-2xl bg-[#F3BA2F] hover:bg-[#e0ab26] text-black font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#F3BA2F]/20 disabled:opacity-40 transition"
                >
                  {isCreatingOrder ? (
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <QrCode className="w-4 h-4" />
                      <span>Generar Código QR de Binance Pay</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="space-y-4 text-center animate-fade-in">
                {/* QR Code Presentation */}
                <div className="p-4 rounded-3xl bg-black border-2 border-[#F3BA2F] inline-block shadow-2xl">
                  {qrDataUrl && <img src={qrDataUrl} alt="Binance Pay QR" className="w-48 h-48 mx-auto rounded-xl" />}
                </div>

                <div>
                  <span className="text-xs uppercase font-extrabold text-[#F3BA2F] tracking-widest block">
                    Orden Binance Pay Activa
                  </span>
                  <div className="text-2xl font-black text-white mt-0.5">
                    ${binanceOrder.amount.toFixed(2)} USDT
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono block mt-1">
                    PrepayId: {binanceOrder.prepayId}
                  </span>
                </div>

                {/* Deep Link to Binance App */}
                <a
                  href={binanceOrder.deepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#F3BA2F] to-amber-500 text-black font-black text-xs flex items-center justify-center gap-2 shadow-lg transition"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>Pagar en la App de Binance (1 Clic)</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>

                {/* Verify status */}
                <button
                  type="button"
                  onClick={handleVerifyPayment}
                  disabled={isVerifying}
                  className="w-full py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 hover:border-ubii-cyan text-slate-200 text-xs font-bold flex items-center justify-center gap-2 transition"
                >
                  {isVerifying ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-ubii-cyan" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-ubii-emerald" />
                  )}
                  <span>{isVerifying ? 'Verificando con Binance...' : 'Ya pagué (Verificar Estado)'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* MODE: WITHDRAW TO BINANCE */}
        {mode === 'withdraw' && (
          <div>
            {withdrawSuccess ? (
              <div className="py-5 text-center space-y-3 animate-fade-in">
                <div className="w-16 h-16 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <h3 className="text-xl font-black text-white">¡Retiro Despachado!</h3>
                <p className="text-xs text-slate-400">
                  Se enviaron <strong className="text-white">${withdrawSuccess.amount.toFixed(2)} USDT</strong> a tu cuenta de Binance.
                </p>
                <div className="p-3.5 rounded-2xl bg-ubii-cardElevated border border-white/5 text-xs text-left space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Destino:</span>
                    <span className="font-bold text-white">{withdrawSuccess.recipientType}: {withdrawSuccess.recipientValue}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">ID de Operación:</span>
                    <span className="font-mono text-ubii-cyan">{withdrawSuccess.payoutId}</span>
                  </div>
                </div>
                <button
                  onClick={handleClose}
                  className="w-full py-3.5 mt-3 rounded-2xl bg-[#F3BA2F] text-black font-black text-xs hover:opacity-95 transition"
                >
                  Cerrar
                </button>
              </div>
            ) : (
              <form onSubmit={handleWithdraw} className="space-y-4">
                <div className="p-3 rounded-2xl bg-ubii-cardElevated border border-white/5 flex justify-between items-center text-xs">
                  <span className="text-slate-400">Saldo de Billetera:</span>
                  <span className="font-black text-[#F3BA2F]">${Number(user.walletBalance ?? 0).toFixed(2)} USD</span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">
                    Tipo de Identificador Binance
                  </label>
                  <div className="grid grid-cols-3 gap-2 text-xs font-bold">
                    {(['PAY_ID', 'UID', 'EMAIL'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setRecipientType(t)}
                        className={`py-2 rounded-xl border transition ${
                          recipientType === t
                            ? 'bg-[#F3BA2F]/20 border-[#F3BA2F] text-[#F3BA2F]'
                            : 'bg-ubii-cardElevated border-slate-700 text-slate-400'
                        }`}
                      >
                        {t === 'PAY_ID' ? 'Pay ID' : t === 'UID' ? 'Binance UID' : 'Email'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">
                    {recipientType === 'PAY_ID' ? 'Binance Pay ID (8-9 dígitos)' : recipientType === 'UID' ? 'Binance User ID (UID)' : 'Correo de Binance'}
                  </label>
                  <input
                    type="text"
                    placeholder={recipientType === 'EMAIL' ? 'usuario@binance.com' : 'Ej: 284910284'}
                    value={recipientValue}
                    onChange={(e) => setRecipientValue(e.target.value)}
                    required
                    className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white font-medium text-xs focus:outline-none focus:border-[#F3BA2F] transition"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">
                    Monto a Retirar (USDT)
                  </label>
                  <div className="relative">
                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      max={user.availableLimit}
                      placeholder="0.00"
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value)}
                      required
                      className="w-full pl-8 pr-16 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white font-bold text-sm focus:outline-none focus:border-[#F3BA2F] transition"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-black text-[#F3BA2F]">USDT</span>
                  </div>
                </div>

                {withdrawError && (
                  <p className="text-[11px] text-rose-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" /> {withdrawError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isWithdrawing || !recipientValue.trim() || !withdrawAmount}
                  className="w-full py-4 rounded-2xl bg-[#F3BA2F] hover:bg-[#e0ab26] text-black font-black text-sm flex items-center justify-center gap-2 shadow-lg transition disabled:opacity-40"
                >
                  {isWithdrawing ? (
                    <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <ArrowUpRight className="w-4 h-4 stroke-[3]" />
                      <span>Retirar Fondos a Binance</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
