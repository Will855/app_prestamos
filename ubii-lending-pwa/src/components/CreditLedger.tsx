import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { UserCreditProfile } from '../types';
import { formatUSD, formatVES } from '../utils/format';

interface CreditLedgerProps {
  user: UserCreditProfile;
  onRequestLoan: () => void;
  currencyMode?: 'USD' | 'VES';
  bcvRate?: number;
}

/**
 * Libreta de Cupo.
 *
 * Ubii es una linea de microcredito bimonetaria, no una tarjeta de plastico:
 * la cifra principal es el cupo disponible y debajo su equivalente exacto en
 * bolivares a la tasa oficial del BCV. Superficie solida de tinta verde
 * profundo, sin gradientes ni adornos de tarjeta bancaria.
 */
export const CreditLedger: React.FC<CreditLedgerProps> = ({
  user,
  onRequestLoan,
  currencyMode = 'USD',
  bcvRate = 896.12,
}) => {
  const [showBalance, setShowBalance] = useState(true);

  const availableVES = user.availableLimit * bcvRate;
  const totalVES = user.totalLimit * bcvRate;
  const walletVES = (user.walletBalance ?? 0) * bcvRate;

  const hidden = '••••••';
  const primary =
    currencyMode === 'USD' ? formatUSD(user.availableLimit) : formatVES(availableVES);
  const secondary =
    currencyMode === 'USD'
      ? `≈ ${formatVES(availableVES)} a tasa BCV ${formatVES(bcvRate)}`
      : `Equivalente a ${formatUSD(user.availableLimit)} a tasa BCV ${formatVES(bcvRate)}`;
  const total = currencyMode === 'USD' ? formatUSD(user.totalLimit) : formatVES(totalVES);
  const wallet = currencyMode === 'USD' ? formatUSD(user.walletBalance ?? 0) : formatVES(walletVES);

  return (
    /*
      En movil la libreta respira 4 px menos a los lados: a 320 px la cifra
      grande en bolivares ("Bs. 1.079.378,38") no cabia en una linea y se
      partia por la mitad. El relleno vertical y el de escritorio no cambian.
    */
    <section aria-labelledby="credit-ledger-title" className="ubii-ledger px-4 py-5 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="credit-ledger-title" className="text-body font-semibold text-ubii-ground">
            Línea de crédito disponible
          </h2>
          <p className="text-meta text-ubii-ground/75 mt-0.5 truncate">{user.tierName}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowBalance((prev) => !prev)}
          aria-label={showBalance ? 'Ocultar saldo' : 'Mostrar saldo'}
          aria-pressed={!showBalance}
          className="w-11 h-11 -m-2 shrink-0 inline-flex items-center justify-center rounded-md text-ubii-ground/80 hover:text-ubii-ground hover:bg-white/10 transition-colors duration-150 ease-ubii"
        >
          {showBalance ? (
            <Eye className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <EyeOff className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
      </div>

      <p className="mt-4 text-figure ubii-num text-ubii-ground break-words">
        {showBalance ? primary : hidden}
      </p>
      <p className="mt-1.5 text-meta ubii-num text-ubii-ground/80 break-words">
        {showBalance ? secondary : hidden}
      </p>

      {/*
        En movil el par de cifras cae a una columna: en dos columnas, un monto
        largo en bolivares no cabe en 320 px y empuja la tarjeta de borde.
      */}
      <dl className="mt-4 pt-4 border-t border-ubii-ledger-border grid grid-cols-1 sm:grid-cols-2 gap-4 text-meta">
        <div>
          <dt className="text-ubii-ground/70">Cupo total</dt>
          <dd className="ubii-num font-semibold text-ubii-ground mt-0.5">{showBalance ? total : hidden}</dd>
        </div>
        <div>
          <dt className="text-ubii-ground/70">Billetera P2P</dt>
          <dd className="ubii-num font-semibold text-ubii-ground mt-0.5">{showBalance ? wallet : hidden}</dd>
        </div>
      </dl>

      <button
        type="button"
        onClick={onRequestLoan}
        className="mt-5 w-full sm:w-auto inline-flex items-center justify-center min-h-[44px] px-5 rounded-md bg-white text-ubii-accent font-semibold text-body transition-colors duration-150 ease-ubii hover:bg-ubii-ground active:bg-ubii-inset"
      >
        Solicitar desembolso
      </button>
    </section>
  );
};
