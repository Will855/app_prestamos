import React, { useState, useEffect } from 'react';
import { QrCode, Copy, Check, Share2, ShieldCheck } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { formatUSD, formatVES } from '../utils/format';
import QRCode from 'qrcode';
import { apiService } from '../services/apiService';
import { BankAccount, UserCreditProfile } from '../types';

interface ReceivePaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserCreditProfile;
  bcvRate: number;
}

export const ReceivePaymentModal: React.FC<ReceivePaymentModalProps> = ({
  isOpen,
  onClose,
  user,
  bcvRate,
}) => {

  const [activeTab, setActiveTab] = useState<'dynamic' | 'static'>('dynamic');
  const [customAmountUSD, setCustomAmountUSD] = useState<string>('10.00');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [defaultBank, setDefaultBank] = useState<BankAccount | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const amountUSD = parseFloat(customAmountUSD) || 0;
  const amountVES = amountUSD * bcvRate;

  useEffect(() => {
    if (!isOpen || !user.id) return;
    apiService
      .getBankAccounts(user.id)
      .then((accounts: BankAccount[]) => {
        if (Array.isArray(accounts) && accounts.length > 0) {
          setDefaultBank(accounts.find((a) => a.isDefault) || accounts[0]);
        }
      })
      .catch(() => {});
  }, [isOpen, user.id]);

  // Generate server-backed dynamic QR or P2P profile reference
  useEffect(() => {
    if (!isOpen || !user.id) return;
    let cancelled = false;

    async function generateQr() {
      setQrError(null);
      try {
        let payload: string;
        if (activeTab === 'dynamic') {
          if (amountUSD <= 0) {
            setQrDataUrl('');
            return;
          }
          const reqData = await apiService.createQrPaymentRequest({
            profileId: user.id!,
            amountUSD,
            concept: `Cobro QR Ubii de ${user.name}`,
          });
          payload = reqData?.qrCodeData || reqData?.qr_code_data || JSON.stringify({
            app: 'ubii_lending',
            type: 'p2p_request',
            requestId: reqData?.id || reqData?.requestId,
          });
        } else {
          payload = JSON.stringify({
            app: 'ubii_lending',
            type: 'account_profile',
            recipientId: user.id,
          });
        }

        const url = await QRCode.toDataURL(payload, {
          width: 240,
          margin: 2,
          color: {
            dark: '#000000',
            light: '#FFFFFF',
          },
        });
        if (!cancelled) setQrDataUrl(url);
      } catch (err: any) {
        if (!cancelled) {
          setQrDataUrl('');
          setQrError(err?.message || 'No se pudo generar el codigo QR en el servidor.');
        }
      }
    }

    const timer = setTimeout(generateQr, activeTab === 'dynamic' ? 350 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, activeTab, customAmountUSD, user.id, user.name, amountUSD]);

  const copyToClipboard = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const bankLabel = defaultBank
    ? `${defaultBank.bankCode} - ${defaultBank.bankName}`
    : 'Billetera Ubii (P2P directo)';
  const bankCodeCopy = defaultBank?.bankCode || '';
  const phoneCopy = defaultBank?.phone || user.phone;

  const handleShare = async () => {
    const shareText = defaultBank
      ? `Datos de Pago Móvil Ubii:\nBanco: ${bankLabel}\nTeléfono: ${phoneCopy}\nC.I.: ${user.ci}\nMonto: ${formatUSD(amountUSD)} USD (${formatVES(amountVES)})`
      : `Cobro P2P Ubii a ${user.name}\nTeléfono: ${user.phone}\nC.I.: ${user.ci}\nMonto: ${formatUSD(amountUSD)} USD`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Pago Ubii a ${user.name}`,
          text: shareText,
        });
      } catch (e) {
        console.warn('Share dismissed:', e);
      }
    } else {
      copyToClipboard('all', shareText);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Recibir pagos"
      subtitle="Código QR y datos de Pago Móvil"
      icon={<QrCode className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-4">
        {/* Pestanas */}
        <div role="tablist" aria-label="Tipo de cobro" className="flex border-b border-ubii-border">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dynamic'}
            onClick={() => setActiveTab('dynamic')}
            className={`flex-1 min-h-[44px] px-3 -mb-px border-b-2 text-body transition-colors duration-150 ease-ubii ${
              activeTab === 'dynamic'
                ? 'border-ubii-accent text-ubii-accent font-semibold'
                : 'border-transparent text-ubii-muted hover:text-ubii-ink'
            }`}
          >
            QR con monto
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'static'}
            onClick={() => setActiveTab('static')}
            className={`flex-1 min-h-[44px] px-3 -mb-px border-b-2 text-body transition-colors duration-150 ease-ubii ${
              activeTab === 'static'
                ? 'border-ubii-accent text-ubii-accent font-semibold'
                : 'border-transparent text-ubii-muted hover:text-ubii-ink'
            }`}
          >
            Datos de cuenta
          </button>
        </div>

        {activeTab === 'dynamic' && (
          <div>
            <div className="flex items-center justify-between gap-3 mb-1.5">
              <label htmlFor="receive-amount" className="text-meta font-semibold text-ubii-ink">
                Monto a cobrar (USD)
              </label>
              <div className="flex gap-1">
                {['5', '10', '25', '50'].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setCustomAmountUSD(`${val}.00`)}
                    className="min-w-[40px] min-h-[36px] px-2 rounded-sm bg-ubii-inset text-meta font-semibold ubii-num text-ubii-ink hover:bg-ubii-border transition-colors duration-150 ease-ubii"
                    aria-label={`Cobrar ${val} dólares`}
                  >
                    ${val}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-body font-semibold text-ubii-muted">
                $
              </span>
              <input
                id="receive-amount"
                name="amount"
                type="number"
                inputMode="decimal"
                autoComplete="off"
                step="0.01"
                min="0.5"
                value={customAmountUSD}
                onChange={(e) => setCustomAmountUSD(e.target.value)}
                className="ubii-input pl-7 pr-14 ubii-num"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-meta font-semibold text-ubii-muted">
                USD
              </span>
            </div>

            <p className="mt-1.5 text-right text-meta ubii-num text-ubii-muted">
              ≈ {formatVES(amountVES)} (tasa BCV)
            </p>
          </div>
        )}

        {/* QR: tamano fijo y fondo blanco con margen para lectura fiable por camara */}
        <div className="mx-auto w-fit p-4 rounded-md bg-white border border-ubii-border text-center">
          {qrError ? (
            <p className="p-4 max-w-[240px] text-meta text-ubii-danger font-semibold">{qrError}</p>
          ) : qrDataUrl ? (
            <img src={qrDataUrl} alt="Código QR de cobro en Ubii" width={240} height={240} className="w-[240px] h-[240px]" />
          ) : (
            <div className="w-[240px] h-[240px] ubii-skeleton" aria-live="polite">
              <span className="sr-only">Generando código QR…</span>
            </div>
          )}

          <p className="mt-3 text-meta text-ubii-muted">Escanea con la app de Ubii o la cámara</p>
          {activeTab === 'dynamic' && (
            <p className="mt-0.5 text-h2 ubii-num text-ubii-ink">{formatUSD(amountUSD)} USD</p>
          )}
        </div>

        {/* Datos para Pago Movil */}
        <div className="border-y border-ubii-border">
          <div className="py-2.5 flex items-center justify-between gap-3">
            <h3 className="text-h2 text-ubii-ink">Datos para Pago Móvil</h3>
            <span className="inline-flex items-center gap-1 text-meta text-ubii-ok font-semibold">
              <ShieldCheck className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              Titular verificado
            </span>
          </div>
          <dl className="divide-y divide-ubii-border border-t border-ubii-border text-meta">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Banco o canal</dt>
              <dd className="flex items-center gap-1 min-w-0">
                <span className="font-semibold text-ubii-ink text-right">{bankLabel}</span>
                {bankCodeCopy && (
                  <button
                    type="button"
                    onClick={() => copyToClipboard('bank', bankCodeCopy)}
                    className="ubii-icon-btn shrink-0"
                    aria-label="Copiar código de banco"
                  >
                    {copiedKey === 'bank' ? (
                      <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Copy className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                    )}
                  </button>
                )}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Teléfono</dt>
              <dd className="flex items-center gap-1">
                <span className="ubii-code ubii-num font-semibold text-ubii-ink">{phoneCopy}</span>
                <button
                  type="button"
                  onClick={() => copyToClipboard('phone', phoneCopy)}
                  className="ubii-icon-btn"
                  aria-label="Copiar teléfono"
                >
                  {copiedKey === 'phone' ? (
                    <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">C.I. o RIF</dt>
              <dd className="flex items-center gap-1">
                <span className="ubii-code font-semibold text-ubii-ink">{user.ci}</span>
                <button
                  type="button"
                  onClick={() => copyToClipboard('ci', user.ci.replace(/\D/g, ''))}
                  className="ubii-icon-btn"
                  aria-label="Copiar cédula"
                >
                  {copiedKey === 'ci' ? (
                    <Check className="w-4 h-4 text-ubii-ok" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>
              </dd>
            </div>
          </dl>
        </div>

        <button type="button" onClick={handleShare} className="ubii-btn-secondary w-full">
          <Share2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>Compartir datos de cobro</span>
        </button>
      </div>
    </ModalShell>
  );
};
