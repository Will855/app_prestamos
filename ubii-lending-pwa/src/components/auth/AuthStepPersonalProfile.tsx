import React from 'react';
import { Lock, Eye, EyeOff, Loader2, Zap, ArrowLeft } from 'lucide-react';

interface AuthStepPersonalProfileProps {
  firstName: string;
  onChangeFirstName: (val: string) => void;
  lastName: string;
  onChangeLastName: (val: string) => void;
  birthDate: string;
  onChangeBirthDate: (val: string) => void;
  occupation: string;
  onChangeOccupation: (val: string) => void;
  monthlyIncome: number;
  onChangeMonthlyIncome: (val: number) => void;
  password: string;
  onChangePassword: (val: string) => void;
  confirmPassword: string;
  onChangeConfirmPassword: (val: string) => void;
  showPassword: boolean;
  onToggleShowPassword: () => void;
  termsAccepted: boolean;
  onChangeTermsAccepted: (val: boolean) => void;
  isLoading: boolean;
  onBack: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AuthStepPersonalProfile({
  firstName,
  onChangeFirstName,
  lastName,
  onChangeLastName,
  birthDate,
  onChangeBirthDate,
  occupation,
  onChangeOccupation,
  monthlyIncome,
  onChangeMonthlyIncome,
  password,
  onChangePassword,
  confirmPassword,
  onChangeConfirmPassword,
  showPassword,
  onToggleShowPassword,
  termsAccepted,
  onChangeTermsAccepted,
  isLoading,
  onBack,
  onSubmit,
}: AuthStepPersonalProfileProps) {
  return (
    <form onSubmit={onSubmit} className="space-y-4 animate-fade-in">
      <div>
        <h2 className="text-xl font-bold text-white mb-1">Perfil y Seguridad</h2>
        <p className="text-xs text-gray-400">Completa tus datos personales y crea tu contraseña segura.</p>
      </div>

      {/* Names */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1.5">Nombres</label>
          <input
            type="text"
            value={firstName}
            onChange={(e) => onChangeFirstName(e.target.value)}
            placeholder="Ej. Carlos"
            required
            className="w-full bg-[#1A2234] border border-white/10 rounded-xl px-3.5 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1.5">Apellidos</label>
          <input
            type="text"
            value={lastName}
            onChange={(e) => onChangeLastName(e.target.value)}
            placeholder="Ej. Mendoza"
            required
            className="w-full bg-[#1A2234] border border-white/10 rounded-xl px-3.5 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
        </div>
      </div>

      {/* Birth Date */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-1.5">Fecha de Nacimiento</label>
        <input
          type="date"
          value={birthDate}
          onChange={(e) => onChangeBirthDate(e.target.value)}
          required
          className="w-full bg-[#1A2234] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7B2CBF]"
        />
      </div>

      {/* Occupation and Income */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1.5">Ocupación</label>
          <select
            value={occupation}
            onChange={(e) => onChangeOccupation(e.target.value)}
            className="w-full bg-[#1A2234] border border-white/10 rounded-xl px-2.5 py-3 text-xs text-white font-medium focus:outline-none focus:border-[#7B2CBF]"
          >
            <option value="Comerciante">Comerciante</option>
            <option value="Empleado Privado">Empleado Privado</option>
            <option value="Empleado Público">Empleado Público</option>
            <option value="Independiente">Independiente</option>
            <option value="Emprendedor">Emprendedor</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1.5">Ingreso Estimado</label>
          <div className="relative">
            <input
              type="number"
              value={monthlyIncome}
              onChange={(e) => onChangeMonthlyIncome(Number(e.target.value))}
              className="w-full bg-[#1A2234] border border-white/10 rounded-xl px-3 py-3 text-xs text-white font-bold focus:outline-none focus:border-[#7B2CBF]"
            />
            <span className="absolute right-3 top-3 text-xs text-gray-400">USD</span>
          </div>
        </div>
      </div>

      {/* Password */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-1.5">
          Contraseña (mínimo 6 caracteres)
        </label>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
            <Lock className="w-4 h-4" />
          </div>
          <input
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => onChangePassword(e.target.value)}
            placeholder="Contraseña segura"
            required
            className="w-full bg-[#1A2234] border border-white/10 rounded-xl pl-10 pr-11 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
          <button
            type="button"
            onClick={onToggleShowPassword}
            className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-white"
          >
            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Confirm Password */}
      <div>
        <label className="block text-xs font-semibold text-gray-300 mb-1.5">Confirmar Contraseña</label>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
            <Lock className="w-4 h-4" />
          </div>
          <input
            type={showPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => onChangeConfirmPassword(e.target.value)}
            placeholder="Repite la contraseña"
            required
            className="w-full bg-[#1A2234] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
          />
        </div>
      </div>

      {/* Terms checkbox */}
      <div className="pt-1">
        <label className="flex items-start gap-2.5 text-xs text-gray-400 cursor-pointer">
          <input
            type="checkbox"
            checked={termsAccepted}
            onChange={(e) => onChangeTermsAccepted(e.target.checked)}
            className="mt-0.5 rounded border-gray-700 text-[#7B2CBF] focus:ring-[#7B2CBF] bg-[#1A2234]"
          />
          <span>
            Acepto los términos de servicio, políticas de crédito gamificado y custodia segura de Ubii Crédito.
          </span>
        </label>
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
          disabled={isLoading}
          className="flex-2 py-3.5 bg-gradient-to-r from-[#7B2CBF] to-[#00F0FF] text-white font-bold rounded-2xl shadow-lg shadow-[#7B2CBF]/30 flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Enviando a revisión...</span>
            </>
          ) : (
            <>
              <span>Enviar a Verificación</span>
              <Zap className="w-4 h-4 fill-white" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
