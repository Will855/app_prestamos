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
    <form onSubmit={handleProceed} className="space-y-4 animate-fade-in">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Verificación KYC y Biometría</h2>
        <p className="text-xs text-gray-400">
          Captura tu documento y selfie en vivo para verificación de identidad (estilo Binance).
        </p>
      </div>

      <div className="space-y-3 pt-1">
        <div className="text-xs font-bold text-[#00F0FF] uppercase tracking-wider flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5" />
          <span>Capturas con Cámara en Vivo</span>
        </div>

        {/* 1. Cédula ID Capture Card */}
        <div className="p-3.5 rounded-2xl bg-[#1A2234] border border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                cedulaPhoto
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-800 text-gray-400'
              }`}
            >
              {cedulaPhoto ? <Check className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />}
            </div>
            <div>
              <span className="font-bold text-xs text-white block">Foto de tu Cédula</span>
              <span className="text-[11px] text-gray-400">
                {cedulaPhoto ? '✅ Cédula capturada' : 'Anverso con cámara trasera'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenCedulaCamera}
            className={`px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 transition active:scale-95 ${
              cedulaPhoto
                ? 'bg-slate-800 text-gray-300 hover:text-white'
                : 'bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF] text-black shadow-md shadow-[#7B2CBF]/30'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{cedulaPhoto ? 'Cambiar' : 'Abrir Cámara'}</span>
          </button>
        </div>

        {/* 2. Live Selfie Capture Card */}
        <div className="p-3.5 rounded-2xl bg-[#1A2234] border border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                selfiePhoto
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-800 text-gray-400'
              }`}
            >
              {selfiePhoto ? <Check className="w-5 h-5" /> : <UserCheck className="w-5 h-5" />}
            </div>
            <div>
              <span className="font-bold text-xs text-white block">Selfie Facial en Vivo</span>
              <span className="text-[11px] text-gray-400">
                {selfiePhoto ? '✅ Rostro capturado' : 'Cámara frontal con buena luz'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSelfieCamera}
            className={`px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 transition active:scale-95 ${
              selfiePhoto
                ? 'bg-slate-800 text-gray-300 hover:text-white'
                : 'bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF] text-black shadow-md shadow-[#7B2CBF]/30'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{selfiePhoto ? 'Cambiar' : 'Abrir Cámara'}</span>
          </button>
        </div>
      </div>

      <div className="p-3 bg-gradient-to-r from-amber-500/10 to-yellow-500/10 border border-amber-500/20 rounded-xl text-[11px] text-amber-300 flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 shrink-0 text-amber-400" />
        <span>Revisión manual: Tus fotos serán evaluadas por la mesa de control de crédito.</span>
      </div>

      <div className="flex gap-3 pt-2">
        <button
          type="button"
          onClick={onBack}
          className="flex-1 py-3.5 bg-gray-800 text-gray-300 font-bold rounded-2xl flex items-center justify-center gap-1 active:scale-95 transition-all"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Atrás</span>
        </button>
        <button
          type="submit"
          disabled={!cedulaPhoto || !selfiePhoto}
          className="flex-2 py-3.5 bg-gradient-to-r from-[#7B2CBF] to-[#9D4EDD] text-white font-bold rounded-2xl shadow-lg shadow-[#7B2CBF]/30 flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
        >
          <span>Siguiente</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </form>
  );
}
