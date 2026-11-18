import React from 'react';
import { Bell, Sparkles, LogOut, ArrowRightLeft } from 'lucide-react';
import { UserCreditProfile } from '../types';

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

export const Header: React.FC<HeaderProps> = ({
  user,
  currencyMode,
  onToggleCurrencyMode,
  bcvRate,
  unreadNotificationsCount,
  onOpenNotifications,
  onOpenRoadmap,
  onOpenAdminBackoffice,
  onLogout,
}) => {
  return (
    <header className="px-5 pt-3 pb-2 sticky top-0 bg-ubii-bg/95 backdrop-blur-md z-30 border-b border-white/5 space-y-2">
      {/* Top micro bar: Bimonetary switch + Official BCV Rate indicator */}
      <div className="flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-1.5 text-slate-400">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>Tasa Oficial BCV:</span>
          <span className="font-bold text-white">
            Bs. {bcvRate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>

        {/* Bimonetary Currency Switcher Button */}
        <button
          type="button"
          onClick={onToggleCurrencyMode}
          className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-ubii-cardElevated border border-white/10 hover:border-ubii-cyan transition text-slate-200"
          title="Alternar vista de moneda (USD / Bs. BCV)"
        >
          <span className={`font-black ${currencyMode === 'USD' ? 'text-ubii-cyan' : 'text-slate-500'}`}>
            USD
          </span>
          <ArrowRightLeft className="w-3 h-3 text-slate-400" />
          <span className={`font-black ${currencyMode === 'VES' ? 'text-emerald-400' : 'text-slate-500'}`}>
            Bs.
          </span>
        </button>
      </div>

      {/* Main header row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="relative">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-ubii-purple to-ubii-cyan p-[2px] flex items-center justify-center">
              <div className="w-full h-full bg-ubii-card rounded-2xl flex items-center justify-center font-bold text-xs text-white">
                {user.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}
              </div>
            </div>
            <span
              className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 bg-ubii-emerald rounded-full border-2 border-ubii-bg"
              title="Conectado"
            />
          </div>
          <div>
            <span className="text-[11px] font-medium text-slate-400 block leading-tight">
              Hola, {user.name.split(' ')[0]}
            </span>
            <button
              onClick={onOpenRoadmap}
              className="flex items-center gap-1 text-xs font-bold text-ubii-cyan hover:underline leading-tight"
            >
              <Sparkles className="w-3 h-3 animate-pulse" />
              <span>{user.tierName}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Notifications Bell */}
          <button
            onClick={onOpenNotifications}
            className="w-9 h-9 rounded-xl bg-ubii-card border border-ubii-border flex items-center justify-center relative hover:bg-ubii-cardElevated transition"
            aria-label="Notificaciones"
          >
            <Bell className="w-4 h-4 text-slate-300" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-[9px] rounded-full flex items-center justify-center shadow-lg animate-bounce">
                {unreadNotificationsCount}
              </span>
            )}
          </button>

          {/* Logout */}
          {onLogout && (
            <button
              onClick={onLogout}
              className="w-9 h-9 rounded-xl bg-ubii-card border border-ubii-border flex items-center justify-center hover:bg-rose-500/20 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 transition"
              title="Cerrar sesión"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
