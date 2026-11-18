import React from 'react';
import { CheckCircle2, ArrowRight } from 'lucide-react';

interface AuthStepCelebrationProps {
  firstName: string;
  onFinish: () => void;
}

export function AuthStepCelebration({ firstName, onFinish }: AuthStepCelebrationProps) {
  return (
    <div className="text-center py-2 space-y-5 animate-fadeIn">
      <div className="relative inline-block">
        <div className="w-20 h-20 rounded-3xl bg-gradient-to-tr from-[#7B2CBF] via-[#9D4EDD] to-[#00F0FF] flex items-center justify-center mx-auto shadow-2xl shadow-[#7B2CBF]/50">
          <CheckCircle2 className="w-10 h-10 text-white" />
        </div>
        <span className="absolute -top-1 -right-1 text-2xl">⏳</span>
      </div>

      <div>
        <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
          Documentos en Revisión
        </span>
        <h2 className="text-2xl font-black text-white mt-2">
          ¡Solicitud Enviada, {firstName || 'Carlos'}!
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-xs mx-auto">
          Tu Cédula y Selfie fueron recibidas por la mesa de control de riesgo.
        </p>
      </div>

      {/* Status Box */}
      <div className="p-4 rounded-3xl bg-[#1A2234] border border-white/10 text-left space-y-2.5 text-xs">
        <div className="flex items-center justify-between pb-2 border-b border-white/5">
          <span className="text-gray-400">Estado de Cuenta:</span>
          <span className="font-bold text-amber-400">🟡 En Revisión Manual</span>
        </div>
        <div className="flex items-center justify-between pb-2 border-b border-white/5">
          <span className="text-gray-400">Tiempo de Espera:</span>
          <span className="font-semibold text-white">~5 a 15 minutos</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-gray-400">Línea Solicitada:</span>
          <span className="font-bold text-[#00F0FF]">$50.00 USD (Nivel Semilla)</span>
        </div>
      </div>

      <button
        type="button"
        onClick={onFinish}
        className="w-full py-4 bg-gradient-to-r from-[#7B2CBF] via-[#9D4EDD] to-[#00F0FF] text-white font-bold rounded-2xl shadow-xl shadow-[#7B2CBF]/40 flex items-center justify-center gap-2 active:scale-95 transition-all text-base"
      >
        <span>Ir a la Sala de Espera KYC</span>
        <ArrowRight className="w-5 h-5" />
      </button>
    </div>
  );
}
