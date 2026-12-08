import React, { useState, useRef } from 'react';
import {
  Copy,
  Check,
  ShieldCheck,
  AlertCircle,
  Coins,
  Smartphone,
  Clock,
  Upload,
  FileText,
  Trash2,
  Receipt,
  Loader2,
} from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { formatUSD, formatVES } from '../utils/format';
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
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title={`Pagar cuota ${installment.number}`}
      subtitle={`Vencimiento: ${installment.dueDate}`}
      icon={<Receipt className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-4">
        {/* Monto */}
        <div className="ubii-inset-box p-4">
          <p className="text-meta text-ubii-muted">Monto de la cuota</p>
          <p className="mt-1 text-figure ubii-num text-ubii-ink">
            {formatUSD(installment.amount)} <span className="text-meta font-semibold text-ubii-muted">USD</span>
          </p>
          <p className="mt-1 text-body ubii-num text-ubii-ink">
            ≈ {formatVES(amountVES)} <span className="text-meta text-ubii-muted">(tasa BCV)</span>
          </p>
          <p className="mt-1 text-meta text-ubii-muted">Sumas 25 puntos al registrar este pago puntual.</p>
        </div>

        <p className="ubii-notice-warn">
          <Clock className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          <span>
            Una vez reportado, nuestro equipo concilia el pago en la cuenta bancaria. Al confirmarse se liquida la
            cuota y sumas 25 puntos.
          </span>
        </p>

        {/* Metodo */}
        <div role="group" aria-label="Método de pago" className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setPaymentMethod('pago_movil')}
            aria-pressed={paymentMethod === 'pago_movil'}
            className={`ubii-btn border ${
              paymentMethod === 'pago_movil'
                ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
            }`}
          >
            <Smartphone className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            <span>Pago Móvil</span>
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
            aria-pressed={paymentMethod === 'binance_pay'}
            className={`ubii-btn border ${
              paymentMethod === 'binance_pay'
                ? 'bg-ubii-warn-bg border-ubii-warn text-ubii-warn'
                : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
            }`}
          >
            <Coins className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            <span>Binance Pay</span>
          </button>
        </div>

        {paymentMethod === 'pago_movil' ? (
          <div className="space-y-4">
            {/* Datos de Pago Movil de Ubii */}
            <div className="border-y border-ubii-border">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <h3 className="text-h2 text-ubii-ink">Datos de Pago Móvil de Ubii</h3>
                <span className="text-meta text-ubii-ok font-semibold">Sin comisión</span>
              </div>
              <dl className="divide-y divide-ubii-border border-t border-ubii-border text-meta">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-ubii-muted">Banco receptor</dt>
                  <dd className="font-semibold text-ubii-ink text-right">{paymentDetails.bank}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-ubii-muted">Teléfono</dt>
                  <dd className="flex items-center gap-1">
                    <span className="ubii-code ubii-num font-semibold text-ubii-ink">{paymentDetails.phone}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('phone', paymentDetails.phone)}
                      className="ubii-icon-btn"
                      aria-label="Copiar teléfono"
                    >
                      {copiedField === 'phone' ? (
                        <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Copy className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-ubii-muted">RIF</dt>
                  <dd className="flex items-center gap-1">
                    <span className="ubii-code font-semibold text-ubii-ink">{paymentDetails.rif}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('rif', paymentDetails.rif)}
                      className="ubii-icon-btn"
                      aria-label="Copiar RIF"
                    >
                      {copiedField === 'rif' ? (
                        <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Copy className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                      )}
                    </button>
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-ubii-muted">Monto exacto en Bs.</dt>
                  <dd className="ubii-num font-semibold text-ubii-ink">{formatVES(amountVES)}</dd>
                </div>
              </dl>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="payment-bank-origin" className="ubii-label">
                  Banco de origen
                </label>
                <select
                  id="payment-bank-origin"
                  name="bank-origin"
                  value={bankOrigin}
                  onChange={(e) => setBankOrigin(e.target.value)}
                  className="ubii-input"
                >
                  {VENEZUELAN_BANKS.map((b) => (
                    <option key={b.code} value={b.name}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="payment-payer-phone" className="ubii-label">
                  Teléfono emisor (opcional)
                </label>
                <input
                  id="payment-payer-phone"
                  name="payer-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="04141234567"
                  value={payerPhone}
                  onChange={(e) => setPayerPhone(e.target.value)}
                  className="ubii-input ubii-num"
                />
              </div>

              <div>
                <label htmlFor="payment-reference" className="ubii-label">
                  Número de referencia bancaria (4 a 15 dígitos)
                </label>
                <input
                  id="payment-reference"
                  name="reference"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="849201"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  maxLength={15}
                  className="ubii-input ubii-num"
                />
              </div>

              <div>
                <label htmlFor="receipt-file-input" className="ubii-label">
                  Comprobante o captura del pago (opcional)
                </label>
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*,application/pdf"
                  onChange={handleFileChange}
                  className="sr-only"
                  id="receipt-file-input"
                />

                {receiptFile ? (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-md border border-ubii-border">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-ubii-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span className="text-meta text-ubii-ink truncate">{receiptFile.name}</span>
                      <span className="text-meta ubii-num text-ubii-muted shrink-0">
                        ({(receiptFile.size / 1024).toFixed(0)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRemoveFile}
                      className="ubii-icon-btn text-ubii-danger shrink-0"
                      aria-label="Quitar el comprobante"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="ubii-btn-secondary w-full border-dashed"
                  >
                    <Upload className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span>Seleccionar foto o captura</span>
                  </button>
                )}
              </div>

              {error && (
                <p role="alert" className="ubii-notice-danger">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{error}</span>
                </p>
              )}

              <button
                type="submit"
                disabled={isProcessing || isAlreadyUnderReview || !hasDestination}
                className="ubii-btn-primary w-full"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                    <span>Reportando pago…</span>
                  </>
                ) : isAlreadyUnderReview ? (
                  <>
                    <Clock className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span>Pago ya en verificación</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    <span>Reportar pago para verificación</span>
                  </>
                )}
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-body text-ubii-muted">
              Paga tu cuota en USDT con Binance Pay. Se aplica el IGTF del 3% sobre el monto.
            </p>
            {onOpenBinancePay && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBinancePay();
                }}
                className="ubii-btn-primary w-full"
              >
                <Coins className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Abrir Binance Pay</span>
              </button>
            )}
          </div>
        )}

        <p className="text-meta text-ubii-muted border-t border-ubii-border pt-3">
          Operación sujeta a la normativa SUDEBAN. La equivalencia se calcula con la tasa oficial publicada por el
          Banco Central de Venezuela.
        </p>
      </div>
    </ModalShell>
  );
};
