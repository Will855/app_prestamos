import React, { useState, useEffect, useCallback } from 'react';
import { UserCreditProfile, BankAccount } from '../types';
import { LogOut, Building2, Smartphone, Plus, Trash2, ShieldCheck, Check } from 'lucide-react';
import { apiService } from '../services/apiService';
import { BankAccountModal } from '../components/BankAccountModal';

interface ProfileViewProps {
  user: UserCreditProfile;
  isDemoMode?: boolean;
  onOpenAdminBackoffice?: () => void;
  onLogout: () => void;
}

export function ProfileView({
  user,
  onLogout,
}: ProfileViewProps) {
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [isLoadingBanks, setIsLoadingBanks] = useState<boolean>(true);
  const [isAddBankOpen, setIsAddBankOpen] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadBankAccounts = useCallback(async () => {
    if (!user.id) return;
    setIsLoadingBanks(true);
    try {
      const accounts = await apiService.getBankAccounts(user.id);
      setBankAccounts(accounts || []);
    } catch (e) {
      console.warn('Error loading bank accounts in profile:', e);
    } finally {
      setIsLoadingBanks(false);
    }
  }, [user.id]);

  useEffect(() => {
    loadBankAccounts();
  }, [loadBankAccounts]);

  const handleDeleteAccount = async (id: string) => {
    if (!user.id) return;
    if (!confirm('¿Estás seguro de que deseas eliminar este destino bancario?')) return;
    setDeletingId(id);
    try {
      await apiService.deleteBankAccount(id, user.id);
      setBankAccounts((prev) => prev.filter((a) => a.id !== id));
    } catch (e: any) {
      alert(e.message || 'Error al eliminar cuenta');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <main className="p-5 animate-fade-in space-y-4 pb-20">
      <div className="pt-2">
        <h1 className="text-xl font-extrabold text-white">Mi Perfil</h1>
        <p className="text-xs text-slate-400">Datos personales y cuentas de desembolso</p>
      </div>

      {/* User Information Card */}
      <div className="p-5 rounded-3xl bg-ubii-card border border-ubii-border space-y-4 text-xs">
        <div className="flex items-center gap-3 pb-4 border-b border-white/5">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-ubii-purple to-ubii-cyan p-0.5">
            <div className="w-full h-full bg-ubii-card rounded-2xl flex items-center justify-center font-bold text-lg text-white">
              {user.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}
            </div>
          </div>
          <div className="flex-1">
            <h3 className="text-base font-bold text-white">{user.name}</h3>
            <span className="text-slate-400 font-medium">Cédula: {user.ci}</span>
            <span className="text-ubii-cyan font-bold block mt-0.5">{user.tierName}</span>
          </div>
          <button
            onClick={onLogout}
            className="p-2.5 rounded-xl bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/20 transition"
            title="Cerrar sesión"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="flex justify-between py-1 border-b border-white/5">
            <span className="text-slate-400">Teléfono:</span>
            <span className="font-semibold text-white">{user.phone}</span>
          </div>
          {user.email && (
            <div className="flex justify-between py-1 border-b border-white/5">
              <span className="text-slate-400">Correo:</span>
              <span className="font-semibold text-white">{user.email}</span>
            </div>
          )}
          <div className="flex justify-between py-1 border-b border-white/5">
            <span className="text-slate-400">Línea de Crédito Total:</span>
            <span className="font-bold text-ubii-cyan">${user.totalLimit.toFixed(2)} USD</span>
          </div>
          <div className="flex justify-between py-1">
            <span className="text-slate-400">Puntaje Crediticio (Score):</span>
            <span className="font-bold text-ubii-emerald">{user.score} puntos</span>
          </div>
        </div>
      </div>

      {/* Real Destination Bank Accounts & Pago Móvil Section */}
      <div className="p-5 rounded-3xl bg-ubii-card border border-ubii-border space-y-4 text-xs">
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-ubii-cyan/10 flex items-center justify-center text-ubii-cyan">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Cuentas Bancarias de Desembolso</h3>
              <span className="text-[11px] text-slate-400">Destinos autorizados para recibir créditos</span>
            </div>
          </div>
          <button
            onClick={() => setIsAddBankOpen(true)}
            className="px-2.5 py-1.5 rounded-xl bg-ubii-cyan/10 hover:bg-ubii-cyan/20 border border-ubii-cyan/30 text-ubii-cyan font-bold text-[11px] flex items-center gap-1 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Agregar</span>
          </button>
        </div>

        {isLoadingBanks ? (
          <div className="py-4 text-center text-slate-400 text-xs animate-pulse">
            Cargando cuentas registradas...
          </div>
        ) : bankAccounts.length === 0 ? (
          <div className="py-4 text-center space-y-2">
            <p className="text-slate-400 text-xs">
              No tienes cuentas bancarias o destinos de Pago Móvil registrados.
            </p>
            <button
              onClick={() => setIsAddBankOpen(true)}
              className="py-2.5 px-4 rounded-xl bg-ubii-cyan/20 hover:bg-ubii-cyan/30 text-ubii-cyan font-bold text-xs inline-flex items-center gap-1.5 border border-ubii-cyan/40 transition"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar Cuenta para Desembolsos</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {bankAccounts.map((account) => (
              <div
                key={account.id}
                className="p-3.5 rounded-2xl bg-ubii-cardElevated border border-white/5 flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-slate-800 flex items-center justify-center text-ubii-cyan">
                    {account.accountType === 'pago_movil' ? (
                      <Smartphone className="w-4 h-4" />
                    ) : (
                      <Building2 className="w-4 h-4" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-white">{account.bankName}</span>
                      {account.isDefault && (
                        <span className="px-1.5 py-0.5 rounded-full bg-ubii-cyan/10 text-ubii-cyan text-[9px] font-bold border border-ubii-cyan/20">
                          Predeterminada
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono block">
                      {account.accountType === 'pago_movil'
                        ? `Pago Móvil: ${account.phone}`
                        : `Cuenta: •••• ${account.accountNumber?.slice(-4)} (${account.accountType})`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-emerald-400 font-semibold flex items-center gap-1">
                    <Check className="w-3 h-3" /> Verificada
                  </span>
                  <button
                    onClick={() => handleDeleteAccount(account.id)}
                    disabled={deletingId === account.id}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 transition"
                    title="Eliminar cuenta"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="p-3 rounded-xl bg-slate-900 border border-white/5 flex items-start gap-2 text-[10px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-ubii-cyan flex-shrink-0 mt-0.5" />
          <span>
            Todas las transferencias se realizan en Bolívares (VES) a la tasa oficial BCV únicamente hacia cuentas pertenecientes al titular <strong>{user.name} ({user.ci})</strong>.
          </span>
        </div>
      </div>

      <div className="pt-2">
        <button
          onClick={onLogout}
          className="w-full py-3.5 rounded-2xl bg-[#1A2234] hover:bg-rose-500/20 text-gray-300 hover:text-rose-400 border border-white/10 font-bold transition flex items-center justify-center gap-2 text-xs"
        >
          <LogOut className="w-4 h-4" />
          <span>Cerrar Sesión</span>
        </button>
      </div>

      {/* Embedded Add Bank Account Modal */}
      <BankAccountModal
        isOpen={isAddBankOpen}
        onClose={() => setIsAddBankOpen(false)}
        user={user}
        onSuccess={(newAcc) => {
          setBankAccounts((prev) => [newAcc, ...prev]);
        }}
      />
    </main>
  );
}
