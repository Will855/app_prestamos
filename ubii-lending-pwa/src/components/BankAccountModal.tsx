import React, { useState } from 'react';
import { Building2, Smartphone, ShieldCheck, Check, AlertCircle, Loader2 } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { UserCreditProfile, BankAccount } from '../types';
import { apiService } from '../services/apiService';

export const VENEZUELAN_BANKS = [
  { code: '0102', name: 'Banco de Venezuela' },
  { code: '0134', name: 'Banesco' },
  { code: '0105', name: 'Banco Mercantil' },
  { code: '0108', name: 'BBVA Provincial' },
  { code: '0172', name: 'Bancamiga' },
  { code: '0191', name: 'Banco Nacional de Crédito (BNC)' },
  { code: '0114', name: 'Bancaribe' },
  { code: '0115', name: 'Banco Exterior' },
  { code: '0175', name: 'Banco Bicentenario' },
  { code: '0174', name: 'Banplus' },
  { code: '0163', name: 'Banco del Tesoro' },
  { code: '0156', name: '100% Banco' },
];

interface BankAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserCreditProfile;
  onSuccess: (newAccount: BankAccount) => void;
}

export const BankAccountModal: React.FC<BankAccountModalProps> = ({
  isOpen,
  onClose,
  user,
  onSuccess,
}) => {
  const [destinationType, setDestinationType] = useState<'pago_movil' | 'corriente' | 'ahorro'>('pago_movil');
  const [selectedBankCode, setSelectedBankCode] = useState<string>('0102');
  const [phone, setPhone] = useState<string>(user.phone || '0412');
  const [accountNumber, setAccountNumber] = useState<string>('');
  const [isDefault, setIsDefault] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Extract Cédula details from user.ci (e.g. "V-28.123.456" -> type: "V", number: "28123456")
  const rawCi = user.ci || 'V-00000000';
  const cedulaType = rawCi.startsWith('E') ? 'E' : 'V';
  const cedulaNumber = rawCi.replace(/\D/g, '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const bankObj = VENEZUELAN_BANKS.find((b) => b.code === selectedBankCode) || VENEZUELAN_BANKS[0];

    if (destinationType === 'pago_movil') {
      const cleanPhone = phone.replace(/\D/g, '');
      if (!/^(0412|0414|0424|0416|0426)[0-9]{7}$/.test(cleanPhone)) {
        setError('El teléfono de Pago Móvil debe ser válido (0412, 0414, 0424, 0416, 0426) con 11 dígitos.');
        return;
      }
    } else {
      const cleanAcc = accountNumber.replace(/\D/g, '');
      if (cleanAcc.length !== 20) {
        setError('El número de cuenta bancaria debe contener exactamente 20 dígitos.');
        return;
      }
      if (!cleanAcc.startsWith(selectedBankCode)) {
        setError(`Los primeros 4 dígitos (${cleanAcc.slice(0, 4)}) deben coincidir con ${bankObj.name} (${selectedBankCode}).`);
        return;
      }
    }

    if (!user.id) {
      setError('Debes tener un perfil activo para registrar tu cuenta.');
      return;
    }

    setIsSubmitting(true);
    try {
      const newAcc = await apiService.registerBankAccount({
        profileId: user.id,
        bankCode: selectedBankCode,
        bankName: bankObj.name,
        accountNumber: destinationType !== 'pago_movil' ? accountNumber.replace(/\D/g, '') : undefined,
        accountType: destinationType,
        phone: destinationType === 'pago_movil' ? phone : undefined,
        cedulaType: cedulaType as 'V' | 'E',
        cedulaNumber,
        accountHolderName: user.name,
        isDefault,
      });

      onSuccess(newAcc);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Error al registrar cuenta bancaria');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="Registrar destino de desembolso"
      subtitle="Cuenta o Pago Móvil para recibir tus créditos"
      icon={<Building2 className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-4">
        <p className="ubii-notice-info">
          <ShieldCheck className="w-4 h-4 text-ubii-accent shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
          <span>
            Por normativa bancaria SUDEBAN, el dinero del crédito solo puede transferirse a cuentas del titular del
            préstamo:{' '}
            <strong className="font-semibold">
              {user.name} ({user.ci})
            </strong>
            .
          </span>
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <span id="bank-destination-type" className="ubii-label">
              Tipo de destino
            </span>
            <div role="group" aria-labelledby="bank-destination-type" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDestinationType('pago_movil')}
                aria-pressed={destinationType === 'pago_movil'}
                className={`ubii-btn border ${
                  destinationType === 'pago_movil'
                    ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                    : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                }`}
              >
                <Smartphone className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Pago Móvil</span>
              </button>

              <button
                type="button"
                onClick={() => setDestinationType('corriente')}
                aria-pressed={destinationType !== 'pago_movil'}
                className={`ubii-btn border ${
                  destinationType !== 'pago_movil'
                    ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                    : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                }`}
              >
                <Building2 className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                <span>Transferencia</span>
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="bank-account-bank" className="ubii-label">
              Banco receptor
            </label>
            <select
              id="bank-account-bank"
              name="bank"
              value={selectedBankCode}
              onChange={(e) => setSelectedBankCode(e.target.value)}
              className="ubii-input"
            >
              {VENEZUELAN_BANKS.map((bank) => (
                <option key={bank.code} value={bank.code}>
                  {bank.name} ({bank.code})
                </option>
              ))}
            </select>
          </div>

          {destinationType === 'pago_movil' ? (
            <div>
              <label htmlFor="bank-account-phone" className="ubii-label">
                Teléfono afiliado a Pago Móvil
              </label>
              <input
                id="bank-account-phone"
                name="phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="04141234567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="ubii-input ubii-num"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="bank-account-number" className="ubii-label">
                Número de cuenta bancaria (20 dígitos)
              </label>
              <input
                id="bank-account-number"
                name="account-number"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                maxLength={20}
                placeholder={`${selectedBankCode}0123456789012345`}
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                className="ubii-input font-mono ubii-num"
              />
              <p className="ubii-help">Debe comenzar con el código {selectedBankCode}.</p>
            </div>
          )}

          <dl className="ubii-inset-box p-3 space-y-1.5 text-meta">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Titular</dt>
              <dd className="font-semibold text-ubii-ink text-right">{user.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Cédula de identidad</dt>
              <dd className="ubii-code font-semibold text-ubii-ink">{user.ci}</dd>
            </div>
          </dl>

          {error && (
            <p role="alert" className="ubii-notice-danger">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <button type="submit" disabled={isSubmitting} className="ubii-btn-primary w-full">
            {isSubmitting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                <span>Guardando…</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                <span>Guardar cuenta de desembolso</span>
              </>
            )}
          </button>
        </form>
      </div>
    </ModalShell>
  );
};
