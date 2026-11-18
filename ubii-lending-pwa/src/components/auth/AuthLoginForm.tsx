import React from 'react';
import { Mail, Lock, Eye, EyeOff, Loader2, ArrowRight } from 'lucide-react';

interface AuthLoginFormProps {
  loginIdentifier: string;
  onChangeIdentifier: (val: string) => void;
  loginPassword: string;
  onChangePassword: (val: string) => void;
  showLoginPassword: boolean;
  onToggleShowPassword: () => void;
  isLoading: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onFillDemo?: () => void;
}

export function AuthLoginForm({
  loginIdentifier,
  onChangeIdentifier,
  loginPassword,
  onChangePassword,
  showLoginPassword,
  onToggleShowPassword,
  isLoading,
  onSubmit,
}: AuthLoginFormProps) {
  return (
    <div className="bg-[#131823]/90 border border-white/10 rounded-3xl p-6 backdrop-blur-xl shadow-2xl">
      <div className="mb-6">
        <h2 className="text-xl font-bold text-white mb-1">¡Bienvenido de vuelta!</h2>
        <p className="text-xs text-gray-400">Ingresa a tu cuenta Ubii para ver tu línea de crédito.</p>
      </div>

      <form onSubmit={onSubmit} className="space-y-4">
        {/* Identifier input */}
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1.5">
            Cédula de Identidad o Correo
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
              <Mail className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={loginIdentifier}
              onChange={(e) => onChangeIdentifier(e.target.value)}
              placeholder="Ej. V-28123456 o tu@correo.com"
              required
              className="w-full bg-[#1A2234] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
            />
          </div>
        </div>

        {/* Password input */}
        <div>
          <label className="block text-xs font-semibold text-gray-300 mb-1.5">
            Contraseña
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
              <Lock className="w-4 h-4" />
            </div>
            <input
              type={showLoginPassword ? 'text' : 'password'}
              value={loginPassword}
              onChange={(e) => onChangePassword(e.target.value)}
              placeholder="Tu contraseña secreta"
              required
              className="w-full bg-[#1A2234] border border-white/10 rounded-xl pl-10 pr-11 py-3 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#7B2CBF]"
            />
            <button
              type="button"
              onClick={onToggleShowPassword}
              className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-gray-400 hover:text-white"
            >
              {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="w-full mt-4 py-3.5 bg-gradient-to-r from-[#7B2CBF] to-[#9D4EDD] hover:from-[#6B24A8] hover:to-[#8B3EC9] text-white font-bold rounded-2xl shadow-lg shadow-[#7B2CBF]/30 flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Verificando credenciales...</span>
            </>
          ) : (
            <>
              <span>Entrar a Ubii</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>
    </div>
  );
}
