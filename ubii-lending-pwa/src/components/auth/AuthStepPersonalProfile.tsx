import React from 'react';
import { Eye, EyeOff, Loader2, ArrowLeft } from 'lucide-react';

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
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <h2 className="text-h2 text-ubii-ink">Perfil y contraseña</h2>
        <p className="text-meta text-ubii-muted mt-0.5">Completa tus datos y crea tu contraseña.</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="register-first-name" className="ubii-label">
            Nombres
          </label>
          <input
            id="register-first-name"
            name="given-name"
            type="text"
            autoComplete="given-name"
            value={firstName}
            onChange={(e) => onChangeFirstName(e.target.value)}
            placeholder="Carlos"
            required
            className="ubii-input"
          />
        </div>
        <div>
          <label htmlFor="register-last-name" className="ubii-label">
            Apellidos
          </label>
          <input
            id="register-last-name"
            name="family-name"
            type="text"
            autoComplete="family-name"
            value={lastName}
            onChange={(e) => onChangeLastName(e.target.value)}
            placeholder="Mendoza"
            required
            className="ubii-input"
          />
        </div>
      </div>

      <div>
        <label htmlFor="register-birth-date" className="ubii-label">
          Fecha de nacimiento
        </label>
        <input
          id="register-birth-date"
          name="bday"
          type="date"
          autoComplete="bday"
          value={birthDate}
          onChange={(e) => onChangeBirthDate(e.target.value)}
          required
          className="ubii-input"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor="register-occupation" className="ubii-label">
            Ocupación
          </label>
          <select
            id="register-occupation"
            name="occupation"
            value={occupation}
            onChange={(e) => onChangeOccupation(e.target.value)}
            className="ubii-input"
          >
            <option value="Comerciante">Comerciante</option>
            <option value="Empleado Privado">Empleado Privado</option>
            <option value="Empleado Público">Empleado Público</option>
            <option value="Independiente">Independiente</option>
            <option value="Emprendedor">Emprendedor</option>
          </select>
        </div>
        <div>
          <label htmlFor="register-income" className="ubii-label">
            Ingreso estimado (USD)
          </label>
          <input
            id="register-income"
            name="monthly-income"
            type="number"
            inputMode="numeric"
            autoComplete="off"
            min={0}
            value={monthlyIncome}
            onChange={(e) => onChangeMonthlyIncome(Number(e.target.value))}
            className="ubii-input ubii-num"
          />
        </div>
      </div>

      <div>
        <label htmlFor="register-password" className="ubii-label">
          Contraseña (mínimo 8 caracteres)
        </label>
        <div className="relative">
          <input
            id="register-password"
            name="new-password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={password}
            onChange={(e) => onChangePassword(e.target.value)}
            placeholder="Mínimo 8 caracteres"
            required
            className="ubii-input pr-12"
          />
          <button
            type="button"
            onClick={onToggleShowPassword}
            className="absolute inset-y-0 right-0 w-11 inline-flex items-center justify-center text-ubii-muted hover:text-ubii-ink rounded-sm"
            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            aria-pressed={showPassword}
          >
            {showPassword ? (
              <EyeOff className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Eye className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="register-confirm-password" className="ubii-label">
          Confirmar contraseña
        </label>
        <input
          id="register-confirm-password"
          name="confirm-password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => onChangeConfirmPassword(e.target.value)}
          placeholder="Repite la contraseña"
          required
          className="ubii-input"
        />
      </div>

      <div className="flex items-start gap-2.5">
        <input
          id="register-terms"
          type="checkbox"
          checked={termsAccepted}
          onChange={(e) => onChangeTermsAccepted(e.target.checked)}
          className="mt-1 w-5 h-5 rounded-sm border-ubii-border text-ubii-accent focus:ring-ubii-accent accent-ubii-accent"
        />
        <label htmlFor="register-terms" className="text-meta text-ubii-muted cursor-pointer">
          Acepto los términos de servicio y la política de crédito de Ubii.
        </label>
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={onBack} disabled={isLoading} className="ubii-btn-secondary flex-1">
          <ArrowLeft className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
          <span>Atrás</span>
        </button>
        <button type="submit" disabled={isLoading} className="ubii-btn-primary flex-[2]">
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              <span>Enviando a revisión…</span>
            </>
          ) : (
            <span>Enviar a verificación</span>
          )}
        </button>
      </div>
    </form>
  );
}
