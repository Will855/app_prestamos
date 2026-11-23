import React, { useState, useEffect } from 'react';
import { X, QrCode, Copy, Check, Share2, DollarSign, Sparkles, Building2, Smartphone, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { UserCreditProfile } from '../types';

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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const amountUSD = parseFloat(customAmountUSD) || 0;
  const amountVES = amountUSD * bcvRate;

  // Generate QR code data whenever amount or tab changes
  useEffect(() => {
    if (!isOpen) return;    
    async function generateQr() {
      try {
        const payload = activeTab === 'dynamic'
          ? JSON.stringify({
              app: 'ubii_lending',
              type: 'p2p_charge',
              recipientId: user.id,
              name: user.name,
              ci: user.ci,
              phone: user.phone,
              amountUSD: amountUSD,
              amountVES: amountVES,
              bcvRate: bcvRate,
            })
          : JSON.stringify({
              app: 'ubii_lending',
              type: 'account_profile',
              recipientId: user.id,
              name: user.name,
              ci: user.ci,
              phone: user.phone,
            });

        const url = await QRCode.toDataURL(payload, {
          width: 280,
          margin: 1.5,
          color: {
            dark: '#000000',
            light: '#FFFFFF',
          },
        });
        setQrDataUrl(url);
      } catch (err) {
        console.error('Error generating QR:', err);
      }
    }
    generateQr();
  }, [activeTab, customAmountUSD, user, bcvRate, amountUSD, amountVES]);

  const copyToClipboard = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Pago Móvil Ubii a ${user.name}`,
          text: `Datos de Pago Móvil:\nBanco: 0102 - Banco de Venezuela\nTeléfono: ${user.phone}\nC.I.: ${user.ci}\nMonto: $${amountUSD.toFixed(2)} USD (Bs. ${amountVES.toFixed(2)})`,
        });
      } catch (e) {
        console.warn('Share dismissed:', e);
      }
    } else {
      copyToClipboard(
        'all',
        `Pago Móvil Ubii - ${user.name} | Banco: 0102 | Teléfono: ${user.phone} | CI: ${user.ci}`
      );
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-ubii-cyan to-teal-400 p-0.5">
              <div className="w-full h-full bg-ubii-card rounded-xl flex items-center justify-center">
                <QrCode className="w-4 h-4 text-ubii-cyan" />
              </div>
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Recibir Pagos / Cobrar</h2>
              <span className="text-[11px] text-slate-400">Código QR y Datos de Pago Móvil</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switch */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-ubii-cardElevated border border-white/5 mb-4 text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('dynamic')}
            className={`py-2 rounded-xl transition ${
              activeTab === 'dynamic'
                ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            QR con Monto (Dinámico)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('static')}
            className={`py-2 rounded-xl transition ${
              activeTab === 'static'
                ? 'bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Datos de Cuenta (Estático)
          </button>
        </div>

        {/* Dynamic Amount Input */}
        {activeTab === 'dynamic' && (
          <div className="mb-4">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-300">
                Monto a Cobrar (USD)
              </label>
              <div className="flex gap-1.5">
                {['5', '10', '25', '50'].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setCustomAmountUSD(`${val}.00`)}
                    className="px-2 py-0.5 rounded-lg bg-slate-800 text-[10px] font-bold text-ubii-cyan hover:bg-slate-700"
                  >
                    ${val}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
              <input
                type="number"
                step="0.01"
                min="0.5"
                value={customAmountUSD}
                onChange={(e) => setCustomAmountUSD(e.target.value)}
                className="w-full pl-8 pr-16 py-2.5 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white text-sm font-bold focus:outline-none focus:border-ubii-cyan transition"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">USD</span>
            </div>

            <div className="mt-1.5 text-right text-[11px] text-slate-400">
              ≈ Bs. {amountVES.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (Tasa BCV)
            </div>
          </div>
        )}

        {/* QR Code Canvas Card */}
        <div className="p-4 rounded-3xl bg-white text-black text-center shadow-xl mx-auto max-w-[260px] mb-5">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="Ubii Pay QR" className="w-full h-auto rounded-xl mx-auto" />
          ) : (
            <div className="w-56 h-56 bg-slate-200 animate-pulse rounded-xl mx-auto" />
          )}

          <div className="mt-2 text-center">
            <span className="text-[10px] uppercase font-black tracking-widest text-slate-500 block">
              Escanea con Ubii App o Cámara
            </span>
            {activeTab === 'dynamic' && (
              <span className="text-base font-black text-black block mt-0.5">
                ${amountUSD.toFixed(2)} USD
              </span>
            )}
          </div>
        </div>

        {/* Pago Móvil Details Card */}
        <div className="p-4 rounded-2xl bg-ubii-cardElevated border border-white/5 space-y-2.5 text-xs mb-4">
          <div className="flex items-center justify-between pb-1 border-b border-white/5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Datos para Pago Móvil
            </span>
            <span className="text-[10px] text-ubii-cyan font-semibold flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> Titularidad Verificada
            </span>
          </div>

          <div className="flex items-center justify-between py-1 border-b border-white/5">
            <span className="text-slate-400">Banco:</span>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-white">0102 - Banco de Venezuela</span>
              <button
                type="button"
                onClick={() => copyToClipboard('bank', '0102')}
                className="text-ubii-cyan hover:text-white"
                title="Copiar código de banco"
              >
                {copiedKey === 'bank' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between py-1 border-b border-white/5">
            <span className="text-slate-400">Teléfono:</span>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-white">{user.phone}</span>
              <button
                type="button"
                onClick={() => copyToClipboard('phone', user.phone)}
                className="text-ubii-cyan hover:text-white"
                title="Copiar teléfono"
              >
                {copiedKey === 'phone' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between py-1">
            <span className="text-slate-400">C.I. / RIF:</span>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-white">{user.ci}</span>
              <button
                type="button"
                onClick={() => copyToClipboard('ci', user.ci.replace(/\D/g, ''))}
                className="text-ubii-cyan hover:text-white"
                title="Copiar cédula"
              >
                {copiedKey === 'ci' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Share Button */}
        <button
          type="button"
          onClick={handleShare}
          className="w-full py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-2 border border-white/10 transition"
        >
          <Share2 className="w-4 h-4 text-ubii-cyan" />
          <span>Compartir Datos de Cobro</span>
        </button>
      </div>
    </div>
  );
};
