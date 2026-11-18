import React from 'react';
import { Mail, Loader2, ArrowRight } from 'lucide-react';

interface AuthStepIdentityProps {
  cedulaType: 'V' | 'E';
  onChangeCedulaType: (val: 'V' | 'E') => void;
  cedulaNumber: string;
  onChangeCedulaNumber: (val: string) => void;
  phonePrefix: string;
  onChangePhonePrefix: (val: string) => void;
  phoneNumber: string;
  onChangePhoneNumber: (val: string) => void;
  email: string;
  onChangeEmail: (val: string) => void;
  isLoading: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onFillDemo?: () => void;
}

export function AuthStepIdentity({
  cedulaType,
  onChangeCedulaType,
  cedulaNumber,
  onChangeCedulaNumber,
  phonePrefix,
  onChangePhonePrefix,
  phoneNumber,
  onChangePhoneNumber,
  email,
  onChangeEmail,
  isLoading,
  onSubmit,
}: AuthStepIdentityProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Crea tu cuenta Ubii</h2>
        <p className="text-xs text-gray-400">Verificación bancaria en 2 pasos.</p>
      </div>

      {/* Cedula Input */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-1.5">
          Cédula de Identidad
        </label>
        <div className="flex gap-2">
          <select
            value={cedulaType}
            onChange={(e) => onChangeCedulaType(e.target.value as 'V' | 'E')}
            className="w-20 bg-[#1A2234] border border-white/10 rounded-xl px-3 py-3 text-sm text-white font-bold focus:outline-none focus:border-[#7B2CBF]"
          >
            <option value="V">V -</option>
            <option value="E">E -</option>
          </select>
          <input
            type="text"
            inputMode="numeric"
            value={cedulaNumber}
            onChange={(e) => onChangeCedulaNumber(e.target.value.replace(/\D/g, '').slice(0, 9))}
            placeholder="Ej. 28123456"
            required
            className="flex-1 bg-[#1A2234] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
        </div>
      </div>

      {/* Phone Input */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-1.5">
          Teléfono Celular (Para código de verificación)
        </label>
        <div className="flex gap-2">
          <select
            value={phonePrefix}
            onChange={(e) => onChangePhonePrefix(e.target.value)}
            className="w-24 bg-[#1A2234] border border-white/10 rounded-xl px-2 py-3 text-sm text-white font-bold focus:outline-none focus:border-[#7B2CBF]"
          >
            <option value="0412">0412</option>
            <option value="0414">0414</option>
            <option value="0424">0424</option>
            <option value="0416">0416</option>
            <option value="0426">0426</option>
          </select>
          <input
            type="tel"
            inputMode="numeric"
            value={phoneNumber}
            onChange={(e) => onChangePhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 7))}
            placeholder="1234567"
            required
            className="flex-1 bg-[#1A2234] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
        </div>
      </div>

      {/* Email Input */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-1.5">
          Correo Electrónico
        </label>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
            <Mail className="w-4 h-4" />
          </div>
          <input
            type="email"
            value={email}
            onChange={(e) => onChangeEmail(e.target.value)}
            placeholder="tu.correo@ejemplo.com"
            required
            className="w-full bg-[#1A2234] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={isLoading}
        className="w-full mt-2 py-3.5 bg-gradient-to-r from-[#7B2CBF] to-[#9D4EDD] text-white font-bold rounded-2xl shadow-lg shadow-[#7B2CBF]/30 flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
      >
        {isLoading ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>Generando código OTP...</span>
          </>
        ) : (
          <>
            <span>Enviar Código de Seguridad</span>
            <ArrowRight className="w-4 h-4" />
          </>
        )}
      </button>
    </form>
  );
}
