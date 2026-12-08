import React from 'react';
import { Loader2 } from 'lucide-react';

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
        <h2 className="text-h2 text-ubii-ink">Crea tu cuenta</h2>
        <p className="text-meta text-ubii-muted mt-0.5">
          Te enviaremos un código de 6 dígitos para confirmar tu teléfono.
        </p>
      </div>

      <div>
        <label htmlFor="register-cedula" className="ubii-label">
          Cédula de identidad
        </label>
        <div className="flex gap-2">
          <select
            id="register-cedula-type"
            aria-label="Tipo de cédula"
            value={cedulaType}
            onChange={(e) => onChangeCedulaType(e.target.value as 'V' | 'E')}
            className="ubii-input w-24 shrink-0 font-semibold"
          >
            <option value="V">V -</option>
            <option value="E">E -</option>
          </select>
          <input
            id="register-cedula"
            name="username"
            type="text"
            inputMode="numeric"
            autoComplete="username"
            spellCheck={false}
            value={cedulaNumber}
            onChange={(e) => onChangeCedulaNumber(e.target.value.replace(/\D/g, '').slice(0, 9))}
            placeholder="28123456"
            required
            className="ubii-input ubii-num"
          />
        </div>
      </div>

      <div>
        <label htmlFor="register-phone" className="ubii-label">
          Teléfono celular
        </label>
        <div className="flex gap-2">
          <select
            id="register-phone-prefix"
            aria-label="Operadora telefónica"
            value={phonePrefix}
            onChange={(e) => onChangePhonePrefix(e.target.value)}
            className="ubii-input w-28 shrink-0 font-semibold ubii-num"
          >
            <option value="0412">0412</option>
            <option value="0414">0414</option>
            <option value="0424">0424</option>
            <option value="0416">0416</option>
            <option value="0426">0426</option>
          </select>
          <input
            id="register-phone"
            name="tel"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            value={phoneNumber}
            onChange={(e) => onChangePhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 7))}
            placeholder="1234567"
            required
            className="ubii-input ubii-num"
          />
        </div>
        <p className="ubii-help">Aquí recibirás el código de verificación.</p>
      </div>

      <div>
        <label htmlFor="register-email" className="ubii-label">
          Correo electrónico
        </label>
        <input
          id="register-email"
          name="email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          value={email}
          onChange={(e) => onChangeEmail(e.target.value)}
          placeholder="tu.correo@ejemplo.com"
          required
          className="ubii-input"
        />
      </div>

      <button type="submit" disabled={isLoading} className="ubii-btn-primary w-full">
        {isLoading ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
            <span>Enviando código…</span>
          </>
        ) : (
          <span>Enviar código de seguridad</span>
        )}
      </button>
    </form>
  );
}
