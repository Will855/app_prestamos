import React from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';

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
    <div className="ubii-card p-5">
      <h2 className="text-h2 text-ubii-ink">Ingresa a tu cuenta</h2>
      <p className="text-meta text-ubii-muted mt-0.5">Consulta tu línea de crédito y tus cuotas.</p>

      <form onSubmit={onSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="login-identifier" className="ubii-label">
            Cédula de identidad o correo
          </label>
          <input
            id="login-identifier"
            name="username"
            type="text"
            autoComplete="username"
            spellCheck={false}
            value={loginIdentifier}
            onChange={(e) => onChangeIdentifier(e.target.value)}
            placeholder="V-28123456 o tu@correo.com"
            required
            className="ubii-input"
          />
        </div>

        <div>
          <label htmlFor="login-password" className="ubii-label">
            Contraseña
          </label>
          <div className="relative">
            <input
              id="login-password"
              name="password"
              type={showLoginPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={loginPassword}
              onChange={(e) => onChangePassword(e.target.value)}
              placeholder="Tu contraseña"
              required
              className="ubii-input pr-12"
            />
            <button
              type="button"
              onClick={onToggleShowPassword}
              className="absolute inset-y-0 right-0 w-11 inline-flex items-center justify-center text-ubii-muted hover:text-ubii-ink rounded-sm"
              aria-label={showLoginPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              aria-pressed={showLoginPassword}
            >
              {showLoginPassword ? (
                <EyeOff className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Eye className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <button type="submit" disabled={isLoading} className="ubii-btn-primary w-full">
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              <span>Verificando credenciales…</span>
            </>
          ) : (
            <span>Iniciar sesión</span>
          )}
        </button>
      </form>
    </div>
  );
}
