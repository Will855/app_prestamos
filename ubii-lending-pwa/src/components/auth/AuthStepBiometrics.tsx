import React from 'react';
import { Camera, Check, CreditCard, UserCheck, ShieldCheck, ArrowLeft, ArrowRight } from 'lucide-react';

interface AuthStepBiometricsProps {
  cedulaPhoto: string | null;
  selfiePhoto: string | null;
  onOpenCedulaCamera: () => void;
  onOpenSelfieCamera: () => void;
  onBack: () => void;
  onNext: () => void;
}

export function AuthStepBiometrics({
  cedulaPhoto,
  selfiePhoto,
  onOpenCedulaCamera,
  onOpenSelfieCamera,
  onBack,
  onNext,
}: AuthStepBiometricsProps) {
  const handleProceed = (e: React.FormEvent) => {
    e.preventDefault();
    onNext();
  };

  return (
    <form onSubmit={handleProceed} className="space-y-4">
      <div>
        <h2 className="text-h2 text-ubii-ink">Verificación de identidad</h2>
        <p className="text-meta text-ubii-muted mt-0.5">
          Captura tu cédula y una selfie en vivo. Un analista de la mesa de control las revisará.
        </p>
      </div>

      <div className="space-y-2">
        {/* 1. Cedula */}
        <div className="p-3 rounded-md border border-ubii-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`w-10 h-10 rounded-sm flex items-center justify-center shrink-0 ${
                cedulaPhoto ? 'bg-ubii-ok-bg text-ubii-ok' : 'bg-ubii-inset text-ubii-muted'
              }`}
            >
              {cedulaPhoto ? (
                <Check className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
              ) : (
                <CreditCard className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-body font-semibold text-ubii-ink">Foto de tu cédula</p>
              <p className="text-meta text-ubii-muted">
                {cedulaPhoto ? 'Cédula capturada' : 'Anverso con la cámara trasera'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenCedulaCamera}
            className={cedulaPhoto ? 'ubii-btn-secondary sm:shrink-0' : 'ubii-btn-primary sm:shrink-0'}
          >
            <Camera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            <span>{cedulaPhoto ? 'Cambiar' : 'Abrir cámara'}</span>
          </button>
        </div>

        {/* 2. Selfie */}
        <div className="p-3 rounded-md border border-ubii-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`w-10 h-10 rounded-sm flex items-center justify-center shrink-0 ${
                selfiePhoto ? 'bg-ubii-ok-bg text-ubii-ok' : 'bg-ubii-inset text-ubii-muted'
              }`}
            >
              {selfiePhoto ? (
                <Check className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
              ) : (
                <UserCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-body font-semibold text-ubii-ink">Selfie en vivo</p>
              <p className="text-meta text-ubii-muted">
                {selfiePhoto ? 'Rostro capturado' : 'Cámara frontal con buena luz'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSelfieCamera}
            className={selfiePhoto ? 'ubii-btn-secondary sm:shrink-0' : 'ubii-btn-primary sm:shrink-0'}
          >
            <Camera className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            <span>{selfiePhoto ? 'Cambiar' : 'Abrir cámara'}</span>
          </button>
        </div>
      </div>

      <p className="ubii-notice-warn">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
        <span>Revisión manual: tus fotos serán evaluadas por la mesa de control de crédito.</span>
      </p>

      <div className="flex gap-2">
        <button type="button" onClick={onBack} className="ubii-btn-secondary flex-1">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>Atrás</span>
        </button>
        <button type="submit" disabled={!cedulaPhoto || !selfiePhoto} className="ubii-btn-primary flex-[2]">
          <span>Siguiente</span>
          <ArrowRight className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
