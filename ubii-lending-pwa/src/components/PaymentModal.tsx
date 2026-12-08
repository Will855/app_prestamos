import React, { useState, useRef } from 'react';
import { 
  X, 
  Copy, 
  Check, 
  ShieldCheck, 
  Sparkles, 
  AlertCircle, 
  Coins, 
  Smartphone, 
  Clock, 
  Upload, 
  Building2, 
  Phone, 
  FileText, 
  Trash2 
} from 'lucide-react';
import { Installment } from '../types';

export const VENEZUELAN_BANKS = [
  { code: '0134', name: 'Banesco Banco Universal' },
  { code: '0102', name: 'Banco de Venezuela' },
  { code: '0105', name: 'Mercantil Banco' },
  { code: '0108', name: 'BBVA Provincial' },
  { code: '0191', name: 'Banco Nacional de Crédito (BNC)' },
  { code: '0172', name: 'Bancamiga Banco Universal' },
  { code: '0114', name: 'Bancaribe' },
  { code: '0115', name: 'Banco Exterior' },
  { code: '0175', name: 'Banco Bicentenario' },
  { code: '0174', name: 'Banplus' },
  { code: '0163', name: 'Banco del Tesoro' },
  { code: '0156', name: '100% Banco' },
];

/**
 * Destino de cobro configurado para la plataforma.
 * Lo sirve el backend: el cliente NUNCA inventa sus datos bancarios.
 */
export interface PaymentDestination {
  bankName: string;
  bankCode?: string;
  phone?: string;
  accountNumber?: string;
  rif?: string;
  conceptPrefix?: string;
}

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  installment: Installment | null;
  bcvRate?: number;
  paymentDestination?: PaymentDestination | null;
  onConfirmPayment: (
    referenceNumber: string,
    method?: string,
    bankOrigin?: string,
    payerPhone?: string,
    receiptFile?: File | null
  ) => Promise<void> | void;
  onOpenBinancePay?: () => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  isOpen,
  onClose,
  installment,
  bcvRate = 896.12,

  paymentDestination = null,
  onConfirmPayment,
  onOpenBinancePay,
}) => {
  const [paymentMethod, setPaymentMethod] = useState<'pago_movil' | 'binance_pay'>('pago_movil');
  const [bankOrigin, setBankOrigin] = useState<string>('Banesco Banco Universal');
  const [payerPhone, setPayerPhone] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Destino de cobro REAL.
  //
  // Antes este objeto traia datos INVENTADOS: un telefono y un RIF que no
  // pertenecen a Ubii. El cliente copiaba ese numero, transferia a una
  // cuenta ajena (o a ninguna) y su pago nunca se conciliaba.
  //
  // Ahora el destino lo sirve el backend (configuracion real). Si no hay
  // destino configurado, el flujo se bloquea en vez de mostrar un numero
  // falso.
  const paymentDetails = {
    bank: paymentDestination?.bankName || '',
    phone: paymentDestination?.phone || '',
    account: paymentDestination?.accountNumber || '',
    rif: paymentDestination?.rif || '',
    concept: `Cuota #${installment?.number ?? ''}`,
  };

  const hasDestination = Boolean(
    paymentDestination && (paymentDestination.phone || paymentDestination.accountNumber)
  );

  const amountVES = (installment?.amount ?? 0) * bcvRate;
  const isAlreadyUnderReview = installment?.status === 'pending_review';

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 5 * 1024 * 1024) {
        setError('El comprobante no debe superar los 5 MB.');
        return;
      }
      setReceiptFile(file);
      setError(null);
    }
  };

  const handleRemoveFile = () => {
    setReceiptFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasDestination) {
      setError('No hay cuentas bancarias de recaudacion configuradas en el servidor.');
      return;
    }
    if (isAlreadyUnderReview) {
      setError('Esta cuota ya tiene un pago reportado en proceso de verificación.');
      return;
    }

    const cleanRef = reference.trim().replace(/\D/g, '');
    if (!cleanRef || cleanRef.length < 4 || cleanRef.length > 15) {
      setError('La referencia bancaria debe contener entre 4 y 15 dígitos numéricos.');
      return;
    }

    const cleanPhone = payerPhone.trim().replace(/[\s-]/g, '');
    if (cleanPhone && !/^(0412|0414|0424|0416|0426)\d{7}$/.test(cleanPhone)) {
      setError('El teléfono emisor debe ser una línea válida venezolana (ej. 04141234567).');
      return;
    }

    setError(null);
    setIsProcessing(true);

    try {
      await onConfirmPayment(cleanRef, paymentMethod, bankOrigin, cleanPhone || undefined, receiptFile);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Error al reportar el pago.');
    } finally {
      setIsProcessing(false);
    }
  };

  if (!isOpen || !installment) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold text-white">Pagar Cuota #{installment.number}</h2>
            <span className="text-xs text-slate-400">Vencimiento: {installment.dueDate}</span>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Amount to Pay Banner */}
        <div className="p-4 rounded-2xl bg-gradient-to-r from-ubii-cardElevated to-slate-900 border border-white/5 text-center mb-4">
          <span className="text-xs text-slate-400 block mb-1">Monto de la cuota a amortizar</span>
          <div className="flex items-baseline justify-center gap-1">
            <span className="text-xl font-bold text-ubii-emerald">$</span>
            <span className="text-3xl font-extrabold text-white">{installment.amount.toFixed(2)}</span>
            <span className="text-xs text-slate-400">USD</span>
          </div>
          <div className="text-xs text-slate-300 font-semibold mt-1">
            ≈ Bs. {amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Tasa BCV)
          </div>
          <span className="text-[11px] text-ubii-cyan font-medium mt-1 inline-flex items-center gap-1">
            <Sparkles className="w-3 h-3" /> +25 Puntos de Score al registrar este pago puntual
          </span>
        </div>

        {/* Informative Conciliation Banner */}
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-200/90 flex items-start gap-3 mb-4 shadow-sm">
          <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed">
            Una vez reportado, tu pago será conciliado por nuestro equipo en la cuenta bancaria. Al confirmarse, se liquidará la cuota y sumarás <strong className="text-amber-300 font-bold">+25 puntos de Score</strong>.
          </p>
        </div>

        {/* Payment Method Switcher */}
        <div className="grid grid-cols-2 gap-2 mb-4 text-xs font-bold">
          <button
            type="button"
            onClick={() => setPaymentMethod('pago_movil')}
            className={`py-2.5 px-3 rounded-2xl flex items-center justify-center gap-1.5 border transition ${
              paymentMethod === 'pago_movil'
                ? 'bg-ubii-emerald/20 border-ubii-emerald text-emerald-300 shadow-md'
                : 'bg-ubii-cardElevated border-slate-700 text-slate-400'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>Pago Móvil (Bs.)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onOpenBinancePay) {
                onClose();
                onOpenBinancePay();
              } else {
                setPaymentMethod('binance_pay');
              }
            }}
            className={`py-2.5 px-3 rounded-2xl flex items-center justify-center gap-1.5 border transition ${
              paymentMethod === 'binance_pay'
                ? 'bg-[#F3BA2F]/20 border-[#F3BA2F] text-[#F3BA2F] shadow-md'
                : 'bg-ubii-cardElevated border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            <Coins className="w-4 h-4" />
            <span>Binance Pay (USDT)</span>
          </button>
        </div>

        {/* Pago Móvil Details & Form */}
        {paymentMethod === 'pago_movil' ? (
          <div>
            <div className="p-4 rounded-2xl bg-slate-900/80 border border-white/5 mb-4 space-y-2.5 text-xs">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-2 flex justify-between">
                <span>Datos de Pago Móvil Ubii</span>
                <span className="text-emerald-400 text-[10px]">Sin comisiones bancarias</span>
              </div>

              <div className="flex items-center justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">Banco Receptor:</span>
                <span className="font-semibold text-white">{paymentDetails.bank}</span>
              </div>

              <div className="flex items-center justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">Teléfono:</span>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">{paymentDetails.phone}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('phone', paymentDetails.phone)}
                    className="text-ubii-cyan hover:text-white transition"
                    title="Copiar teléfono"
                  >
                    {copiedField === 'phone' ? <Check className="w-3.5 h-3.5 text-ubii-emerald" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">RIF:</span>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-white">{paymentDetails.rif}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy('rif', paymentDetails.rif)}
                    className="text-ubii-cyan hover:text-white transition"
                    title="Copiar RIF"
                  >
                    {copiedField === 'rif' ? <Check className="w-3.5 h-3.5 text-ubii-emerald" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between py-1">
                <span className="text-slate-400">Monto exacto en Bs.:</span>
                <span className="font-extrabold text-white">
                  Bs. {amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {/* Form to submit confirmation reference */}
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {/* Select Banco de Origen */}
              <div>
                <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <Building2 className="w-3.5 h-3.5 text-ubii-cyan" />
                  <span>Banco de Origen</span>
                </label>
                <select
                  value={bankOrigin}
                  onChange={(e) => setBankOrigin(e.target.value)}
                  className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white text-xs font-semibold focus:outline-none focus:border-ubii-cyan transition appearance-none cursor-pointer"
                >
                  {VENEZUELAN_BANKS.map((b) => (
                    <option key={b.code} value={b.name} className="bg-slate-900 text-white">
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>

              {/* Teléfono Emisor */}
              <div>
                <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <Phone className="w-3.5 h-3.5 text-ubii-cyan" />
                  <span>Teléfono Emisor (Ordenante del Pago)</span>
                </label>
                <input
                  type="tel"
                  placeholder="Ej: 04141234567"
                  value={payerPhone}
                  onChange={(e) => setPayerPhone(e.target.value)}
                  className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-sm font-semibold focus:outline-none focus:border-ubii-cyan transition"
                />
              </div>

              {/* Número de Referencia Bancaria */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1.5">
                  Número de Referencia Bancaria (4 a 15 dígitos)
                </label>
                <input
                  type="text"
                  placeholder="Ej: 849201"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  maxLength={15}
                  className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-sm font-semibold focus:outline-none focus:border-ubii-cyan transition"
                />
              </div>

              {/* Adjuntar comprobante de pago */}
              <div>
                <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <FileText className="w-3.5 h-3.5 text-ubii-cyan" />
                  <span>Comprobante o Captura de Pago (Opcional)</span>
                </label>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*,application/pdf"
                  onChange={handleFileChange}
                  className="hidden"
                  id="receipt-file-input"
                />

                {receiptFile ? (
                  <div className="flex items-center justify-between p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
                    <div className="flex items-center gap-2 truncate pr-2">
                      <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="text-white font-medium truncate">{receiptFile.name}</span>
                      <span className="text-slate-400 text-[10px] shrink-0">
                        ({(receiptFile.size / 1024).toFixed(0)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRemoveFile}
                      className="p-1 rounded-lg text-rose-400 hover:bg-rose-500/20 transition"
                      title="Eliminar archivo"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2.5 px-4 rounded-2xl bg-ubii-cardElevated border border-dashed border-slate-600 hover:border-ubii-cyan text-slate-400 hover:text-white transition flex items-center justify-center gap-2 text-xs font-semibold"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Seleccionar foto o captura del comprobante</span>
                  </button>
                )}
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-400 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isProcessing || isAlreadyUnderReview || !hasDestination}
                className="w-full py-4 rounded-2xl bg-gradient-to-r from-ubii-emerald to-teal-400 hover:opacity-95 active:scale-[0.98] transition font-bold text-sm text-black flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/30 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isProcessing ? (
                  <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
                ) : isAlreadyUnderReview ? (
                  <>
                    <Clock className="w-4 h-4 text-black" />
                    <span>Pago ya en Verificación</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4 fill-black" />
                    <span>Reportar Pago para Verificación Bancaria</span>
                  </>
                )}
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-4 text-center py-2">
            <p className="text-xs text-slate-400">
              Paga tu cuota directamente en USDT sin comisiones de red utilizando Binance Pay.
            </p>
            {onOpenBinancePay && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBinancePay();
                }}
                className="w-full py-4 rounded-2xl bg-[#F3BA2F] hover:bg-[#e0ab26] text-black font-black text-sm flex items-center justify-center gap-2 shadow-lg transition"
              >
                <Coins className="w-4 h-4" />
                <span>Abrir Pasarela Binance Pay</span>
              </button>
            )}
          </div>
        )}

        {/* Regulatory disclaimer */}
        <div className="mt-4 pt-3 border-t border-white/5 text-center text-[10px] text-slate-500">
          Operación autorizada según la normativa SUDEBAN. Cálculo de equivalencia bajo la tasa oficial publicada por el Banco Central de Venezuela.
        </div>
      </div>
    </div>
  );
};
