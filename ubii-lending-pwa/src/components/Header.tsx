import React from 'react';
import { Bell, LogOut, ChevronRight } from 'lucide-react';
import { UserCreditProfile } from '../types';
import { formatVES, initials } from '../utils/format';

interface HeaderProps {
  user: UserCreditProfile;
  currencyMode: 'USD' | 'VES';
  onToggleCurrencyMode: () => void;
  bcvRate: number;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  onOpenRoadmap: () => void;
  onOpenAdminBackoffice?: () => void;
  onLogout?: () => void;
}

/**
 * Selector segmentado bimonetario: una sola pulsacion alterna entre USD y
 * Bs. (la tasa aplicada es siempre la oficial del BCV).
 */
const CurrencySwitch: React.FC<{
  currencyMode: 'USD' | 'VES';
  onToggle: () => void;
}> = ({ currencyMode, onToggle }) => (
  <div
    role="group"
    aria-label="Moneda de visualización"
    className="inline-flex p-0.5 rounded-sm bg-ubii-inset border border-ubii-border"
  >
    <button
      type="button"
      onClick={() => currencyMode !== 'USD' && onToggle()}
      aria-pressed={currencyMode === 'USD'}
      className={`h-9 px-3 rounded-sm text-meta transition-colors duration-150 ease-ubii ${
        currencyMode === 'USD' ? 'bg-ubii-surface text-ubii-accent font-semibold' : 'text-ubii-muted hover:text-ubii-ink'
      }`}
    >
      USD
    </button>
    <button
      type="button"
      onClick={() => currencyMode !== 'VES' && onToggle()}
      aria-pressed={currencyMode === 'VES'}
      className={`h-9 px-3 rounded-sm text-meta transition-colors duration-150 ease-ubii ${
        currencyMode === 'VES' ? 'bg-ubii-surface text-ubii-accent font-semibold' : 'text-ubii-muted hover:text-ubii-ink'
      }`}
    >
      Bs.
    </button>
  </div>
);

export const Header: React.FC<HeaderProps> = ({
  user,
  currencyMode,
  onToggleCurrencyMode,
  bcvRate,
  unreadNotificationsCount,
  onOpenNotifications,
  onOpenRoadmap,
  onLogout,
}) => {
  const rate = (
    <span className="text-meta text-ubii-muted">
      Tasa oficial BCV <span className="ubii-num font-semibold text-ubii-ink">{formatVES(bcvRate)}</span>
    </span>
  );

  return (
    <header className="sticky top-0 z-30 bg-ubii-surface border-b border-ubii-border">
      <div className="px-4 md:px-0 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="w-10 h-10 rounded-full bg-ubii-inset border border-ubii-border flex items-center justify-center text-meta font-semibold text-ubii-ink shrink-0"
            aria-hidden="true"
          >
            {initials(user.name)}
          </span>
          <div className="min-w-0">
            <p className="text-body font-semibold text-ubii-ink truncate">{user.name}</p>
            <button
              type="button"
              onClick={onOpenRoadmap}
              className="inline-flex items-center gap-1 max-w-full text-meta text-ubii-accent hover:underline rounded-sm"
            >
              <span className="truncate">{user.tierName}</span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden md:flex items-center gap-3 mr-2">
            {rate}
            <CurrencySwitch currencyMode={currencyMode} onToggle={onToggleCurrencyMode} />
          </div>

          <button
            type="button"
            onClick={onOpenNotifications}
            className="ubii-icon-btn relative"
            aria-label={
              unreadNotificationsCount > 0
                ? `Notificaciones, ${unreadNotificationsCount} sin leer`
                : 'Notificaciones'
            }
          >
            <Bell className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            {unreadNotificationsCount > 0 && (
              <span
                aria-hidden="true"
                className="ubii-num absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-ubii-accent text-white text-meta font-semibold flex items-center justify-center"
              >
                {unreadNotificationsCount}
              </span>
            )}
          </button>

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="ubii-icon-btn md:hidden"
              aria-label="Cerrar sesión"
            >
              <LogOut className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Movil: tasa y selector en una segunda fila compacta. */}
      <div className="md:hidden px-4 pb-2.5 flex items-center justify-between gap-3">
        {rate}
        <CurrencySwitch currencyMode={currencyMode} onToggle={onToggleCurrencyMode} />
      </div>
    </header>
  );
};
