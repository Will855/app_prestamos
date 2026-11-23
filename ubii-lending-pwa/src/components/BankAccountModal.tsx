import React, { useState } from 'react';
import { X, Building2, Smartphone, ShieldCheck, Check, AlertCircle } from 'lucide-react';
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
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl relative max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-ubii-cyan/20 flex items-center justify-center text-ubii-cyan">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Registrar Destino de Desembolso</h2>
              <span className="text-xs text-slate-400">Cuenta o Pago Móvil para recibir tus créditos</span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Regulatory Banner */}
        <div className="p-3.5 rounded-2xl bg-ubii-purple/10 border border-ubii-purple/20 text-xs text-purple-200 mb-4 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-ubii-cyan flex-shrink-0 mt-0.5" />
          <span className="text-[11px] leading-relaxed">
            Por normativa bancaria <strong>SUDEBAN</strong>, el dinero del crédito solo puede transferirse a cuentas pertenecientes al titular del préstamo: <strong>{user.name} ({user.ci})</strong>.
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Destination Type Switcher */}
          <div>
            <label className="text-xs font-bold text-slate-300 block mb-1.5">
              Tipo de Destino
            </label>
            <div className="grid grid-cols-2 gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => setDestinationType('pago_movil')}
                className={`py-3 px-3 rounded-2xl flex items-center justify-center gap-1.5 border transition ${
                  destinationType === 'pago_movil'
                    ? 'bg-ubii-cyan/20 border-ubii-cyan text-ubii-cyan shadow-md'
                    : 'bg-ubii-cardElevated border-slate-700 text-slate-400'
                }`}
              >
                <Smartphone className="w-4 h-4" />
                <span>Pago Móvil (Inmediato)</span>
              </button>

              <button
                type="button"
                onClick={() => setDestinationType('corriente')}
                className={`py-3 px-3 rounded-2xl flex items-center justify-center gap-1.5 border transition ${
                  destinationType !== 'pago_movil'
                    ? 'bg-ubii-purple/20 border-ubii-purple text-purple-300 shadow-md'
                    : 'bg-ubii-cardElevated border-slate-700 text-slate-400'
                }`}
              >
                <Building2 className="w-4 h-4" />
                <span>Transferencia (20 Dígitos)</span>
              </button>
            </div>
          </div>

          {/* Bank Selector */}
          <div>
            <label className="text-xs font-bold text-slate-300 block mb-1.5">
              Banco Receptor
            </label>
            <select
              value={selectedBankCode}
              onChange={(e) => setSelectedBankCode(e.target.value)}
              className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white text-xs font-semibold focus:outline-none focus:border-ubii-cyan transition"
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
              <label className="text-xs font-bold text-slate-300 block mb-1.5">
                Teléfono Afiliado a Pago Móvil
              </label>
              <input
                type="tel"
                placeholder="Ej: 04141234567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-sm font-semibold focus:outline-none focus:border-ubii-cyan transition"
              />
            </div>
          ) : (
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5">
                Número de Cuenta Bancaria (20 Dígitos)
              </label>
              <input
                type="text"
                maxLength={20}
                placeholder={`Ej: ${selectedBankCode}0123456789012345`}
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-ubii-cardElevated border border-slate-700 text-white placeholder-slate-500 text-sm font-mono font-semibold focus:outline-none focus:border-ubii-cyan transition tracking-wider"
              />
              <span className="text-[10px] text-slate-400 mt-1 block">
                Debe iniciar con el código {selectedBankCode}.
              </span>
            </div>
          )}

          {/* Locked Identity Verification */}
          <div className="p-3 rounded-xl bg-slate-900 border border-white/5 space-y-1 text-xs">
            <div className="flex justify-between text-slate-400">
              <span>Titular:</span>
              <span className="font-bold text-white">{user.name}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Cédula de Identidad:</span>
              <span className="font-bold text-ubii-cyan">{user.ci}</span>
            </div>
          </div>

          {error && (
            <p className="text-[11px] text-rose-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" /> {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-4 rounded-2xl bg-gradient-to-r from-ubii-cyan to-teal-400 hover:opacity-95 active:scale-[0.98] transition font-bold text-sm text-black flex items-center justify-center gap-2 shadow-lg shadow-cyan-900/30 disabled:opacity-50"
          >
            {isSubmitting ? (
              <div className="w-5 h-5 border-2 border-black border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                <Check className="w-4 h-4 text-black stroke-[3]" />
                <span>Guardar Cuenta de Desembolso</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
