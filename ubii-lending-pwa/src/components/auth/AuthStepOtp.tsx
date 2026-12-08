import React from 'react';
import { RotateCcw, ShieldCheck, ArrowLeft, Loader2, Smartphone } from 'lucide-react';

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
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <h2 className="text-h2 text-ubii-ink">Confirma tu teléfono</h2>
        <p className="text-meta text-ubii-muted mt-0.5">
          Ingresa el código de 6 dígitos enviado al{' '}
          <span className="ubii-num font-semibold text-ubii-ink">
            {phonePrefix}-{phoneNumber}
          </span>
          .
        </p>
      </div>

      {/* Cuando el backend devuelve el codigo (entorno sin pasarela SMS), se muestra como dato de apoyo. */}
      {otpSentCode && (
        <div className="ubii-notice-info items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <Smartphone className="w-5 h-5 text-ubii-accent shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <div className="min-w-0">
              <span className="block text-meta text-ubii-muted">Código devuelto por el servidor</span>
              <span className="ubii-code ubii-num text-h2 font-bold tracking-widest">{otpSentCode}</span>
            </div>
          </div>
          <button type="button" onClick={() => onChangeOtpCode(otpSentCode)} className="ubii-btn-secondary shrink-0">
            Usar código
          </button>
        </div>
      )}

      <div>
        <label htmlFor="otp-code" className="ubii-label">
          Código de 6 dígitos
        </label>
        <input
          id="otp-code"
          name="otp"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={6}
          value={otpCode}
          onChange={(e) => onChangeOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000"
          autoFocus
          required
          className="ubii-input h-14 text-center font-mono text-[1.5rem] font-bold tracking-[0.4em] ubii-num"
        />
      </div>

      <div className="flex items-center justify-between gap-3 text-meta">
        <span className="text-ubii-muted">
          Expira en <span className="ubii-num font-semibold text-ubii-ink">{formatCountdown(otpCountdown)}</span>
        </span>
        <button
          type="button"
          onClick={onResendOtp}
          disabled={isLoading || otpCountdown > 120}
          className="ubii-btn-ghost -mr-3"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>Reenviar código</span>
        </button>
      </div>

      <p className="ubii-notice-info">
        <ShieldCheck className="w-4 h-4 text-ubii-accent shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
        <span>Este código confirma que eres el titular de la línea telefónica.</span>
      </p>

      <div className="flex gap-2">
        <button type="button" onClick={onBack} disabled={isLoading} className="ubii-btn-secondary flex-1">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>Atrás</span>
        </button>
        <button type="submit" disabled={isLoading || otpCode.length !== 6} className="ubii-btn-primary flex-[2]">
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              <span>Verificando…</span>
            </>
          ) : (
            <span>Validar código</span>
          )}
        </button>
      </div>
    </form>
  );
}
