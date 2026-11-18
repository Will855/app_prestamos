import React from 'react';
import { Smartphone, RotateCcw, ShieldCheck, ArrowLeft, Loader2, CheckCircle2 } from 'lucide-react';

interface AuthStepOtpProps {
  phonePrefix: string;
  phoneNumber: string;
  otpCode: string;
  onChangeOtpCode: (val: string) => void;
  otpSentCode: string | null;
  otpCountdown: number;
  formatCountdown: (seconds: number) => string;
  onResendOtp: () => void;
  onBack: () => void;
  onSubmit: (e: React.FormEvent) => void;
  isLoading: boolean;
}

export function AuthStepOtp({
  phonePrefix,
  phoneNumber,
  otpCode,
  onChangeOtpCode,
  otpSentCode,
  otpCountdown,
  formatCountdown,
  onResendOtp,
  onBack,
  onSubmit,
  isLoading,
}: AuthStepOtpProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4 animate-fade-in">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Verificación de Identidad</h2>
        <p className="text-xs text-gray-400">
          Ingresa el código de 6 dígitos enviado a <b className="text-white">{phonePrefix}-{phoneNumber}</b>
        </p>
      </div>

      {/* Simulated SMS/WhatsApp push notification banner */}
      {otpSentCode && (
        <div className="p-3 bg-gradient-to-r from-emerald-500/20 to-teal-500/10 border border-emerald-500/30 rounded-2xl flex items-center justify-between text-xs animate-slide-up">
          <div className="flex items-center gap-2 text-emerald-300">
            <Smartphone className="w-4 h-4 shrink-0" />
            <div>
              <span className="font-bold block">📲 SMS / WhatsApp Entrante:</span>
              <span className="font-mono text-sm tracking-widest font-black text-white">{otpSentCode}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChangeOtpCode(otpSentCode)}
            className="px-2.5 py-1 bg-emerald-500 text-black font-bold text-[11px] rounded-lg hover:bg-emerald-400 transition active:scale-95"
          >
            Copiar
          </button>
        </div>
      )}

      {/* OTP Input */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-2 text-center">
          Código de 6 dígitos
        </label>
        <div className="relative max-w-xs mx-auto">
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={otpCode}
            onChange={(e) => onChangeOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            autoFocus
            required
            className="w-full bg-[#1A2234] border border-white/20 rounded-2xl py-3.5 text-center text-2xl font-mono tracking-[0.5em] text-white focus:outline-none focus:border-[#00F0FF] focus:ring-2 focus:ring-[#00F0FF]/30 font-extrabold"
          />
        </div>
      </div>

      {/* Timer & Resend */}
      <div className="flex items-center justify-between text-xs text-gray-400 pt-1">
        <span>Expira en: <b className="text-amber-400 font-mono">{formatCountdown(otpCountdown)}</b></span>
        <button
          type="button"
          onClick={onResendOtp}
          disabled={isLoading || otpCountdown > 120}
          className="text-[#00F0FF] hover:underline font-semibold disabled:opacity-40 flex items-center gap-1"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reenviar código</span>
        </button>
      </div>

      <div className="p-3 bg-purple-500/10 border border-purple-500/20 rounded-xl text-[11px] text-purple-300 flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#00F0FF]" />
        <span>Protección anti-suplantación: Este código confirma que eres el titular de la línea.</span>
      </div>

      <div className="flex gap-3 pt-2">
        <button
          type="button"
          onClick={onBack}
          disabled={isLoading}
          className="flex-1 py-3.5 bg-gray-800 text-gray-300 font-bold rounded-2xl flex items-center justify-center gap-1 active:scale-95 transition-all"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Atrás</span>
        </button>
        <button
          type="submit"
          disabled={isLoading || otpCode.length !== 6}
          className="flex-2 py-3.5 bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF] text-white font-bold rounded-2xl shadow-lg shadow-[#7B2CBF]/30 flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Verificando...</span>
            </>
          ) : (
            <>
              <span>Validar Código</span>
              <CheckCircle2 className="w-4 h-4" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
