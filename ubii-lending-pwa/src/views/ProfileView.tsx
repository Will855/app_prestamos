import React, { useState, useEffect, useCallback } from 'react';
import { UserCreditProfile, BankAccount } from '../types';
import { LogOut, Building2, Smartphone, Plus, Trash2, ShieldCheck, Check } from 'lucide-react';
import { apiService } from '../services/apiService';
import { BankAccountModal } from '../components/BankAccountModal';
import { formatUSD, initials } from '../utils/format';

interface ProfileViewProps {
  user: UserCreditProfile;
  isDemoMode?: boolean;
  onOpenAdminBackoffice?: () => void;
  onLogout: () => void;
}

export function ProfileView({ user, onLogout }: ProfileViewProps) {
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [isLoadingBanks, setIsLoadingBanks] = useState<boolean>(true);
  const [isAddBankOpen, setIsAddBankOpen] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Confirmacion inline: la cuenta se elimina en dos pasos, sin window.confirm.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
    setDeletingId(id);
    setDeleteError(null);
    try {
      await apiService.deleteBankAccount(id, user.id);
      setBankAccounts((prev) => prev.filter((a) => a.id !== id));
      setConfirmDeleteId(null);
    } catch (e: any) {
      setDeleteError(e.message || 'No se pudo eliminar la cuenta. Intenta de nuevo.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="px-4 md:px-0 py-4 md:py-6 space-y-4 md:space-y-6">
      <div>
        <h1 className="text-h1 text-ubii-ink">Mi perfil</h1>
        <p className="text-meta text-ubii-muted mt-1">Datos personales y cuentas de desembolso.</p>
      </div>

      <div className="grid gap-4 md:gap-6 lg:grid-cols-12 items-start">
        {/* Ficha del titular */}
        <div className="ubii-card lg:col-span-5 min-w-0">
          <div className="p-4 flex items-center gap-3 border-b border-ubii-border">
            <span
              className="w-12 h-12 rounded-full bg-ubii-inset border border-ubii-border flex items-center justify-center text-body font-semibold text-ubii-ink shrink-0"
              aria-hidden="true"
            >
              {initials(user.name)}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-h2 text-ubii-ink truncate">{user.name}</h2>
              <p className="ubii-code text-meta">{user.ci}</p>
              <p className="text-meta text-ubii-accent font-semibold mt-0.5">{user.tierName}</p>
            </div>
            <button type="button" onClick={onLogout} className="ubii-icon-btn shrink-0" aria-label="Cerrar sesión">
              <LogOut className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>

          <dl className="divide-y divide-ubii-border text-body">
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Teléfono</dt>
              <dd className="ubii-num font-semibold text-ubii-ink text-right">{user.phone}</dd>
            </div>
            {user.email && (
              <div className="px-4 py-3 flex items-center justify-between gap-4">
                <dt className="text-ubii-muted">Correo</dt>
                <dd className="font-semibold text-ubii-ink text-right break-all">{user.email}</dd>
              </div>
            )}
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Línea de crédito total</dt>
              <dd className="ubii-num font-semibold text-ubii-ink text-right min-w-0 break-words">{formatUSD(user.totalLimit)}</dd>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-4">
              <dt className="text-ubii-muted">Puntaje crediticio</dt>
              <dd className="ubii-num font-semibold text-ubii-ink text-right">{user.score} puntos</dd>
            </div>
          </dl>
        </div>

        {/* Cuentas de desembolso */}
        <div className="ubii-card lg:col-span-7 min-w-0">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-ubii-border">
            <div className="min-w-0">
              <h2 className="text-h2 text-ubii-ink">Cuentas de desembolso</h2>
              <p className="text-meta text-ubii-muted">Destinos autorizados para recibir créditos.</p>
            </div>
            <button type="button" onClick={() => setIsAddBankOpen(true)} className="ubii-btn-secondary sm:shrink-0">
              <Plus className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Agregar cuenta</span>
            </button>
          </div>

          <div className="p-4">
            {isLoadingBanks ? (
              <div className="space-y-2" aria-live="polite">
                <span className="sr-only">Cargando cuentas registradas…</span>
                <div className="ubii-skeleton h-16" />
                <div className="ubii-skeleton h-16" />
              </div>
            ) : bankAccounts.length === 0 ? (
              <div>
                <p className="text-body text-ubii-ink">No tienes cuentas ni destinos de Pago Móvil registrados.</p>
                <p className="text-meta text-ubii-muted mt-0.5">
                  Registra una cuenta a tu nombre para poder recibir el desembolso.
                </p>
                <button type="button" onClick={() => setIsAddBankOpen(true)} className="ubii-btn-primary mt-3">
                  <Plus className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  <span>Registrar cuenta</span>
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-ubii-border">
                {bankAccounts.map((account) => {
                  const isConfirming = confirmDeleteId === account.id;
                  return (
                    <li key={account.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="w-9 h-9 rounded-sm bg-ubii-inset flex items-center justify-center text-ubii-accent shrink-0">
                            {account.accountType === 'pago_movil' ? (
                              <Smartphone className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <Building2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="text-body font-semibold text-ubii-ink">{account.bankName}</p>
                            <p className="ubii-code text-meta text-ubii-muted break-all">
                              {account.accountType === 'pago_movil'
                                ? `Pago Móvil · ${account.phone}`
                                : `Cuenta ·•••• ${account.accountNumber?.slice(-4)}`}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              {account.isDefault && <span className="ubii-badge-neutral">Predeterminada</span>}
                              <span className="ubii-badge-ok">
                                <Check className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                                Verificada
                              </span>
                            </div>
                          </div>
                        </div>

                        {!isConfirming && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setConfirmDeleteId(account.id);
                            }}
                            className="ubii-icon-btn shrink-0 text-ubii-danger"
                            aria-label={`Eliminar la cuenta de ${account.bankName}`}
                          >
                            <Trash2 className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      {isConfirming && (
                        <div className="ubii-notice-danger mt-3 flex-col sm:flex-row sm:items-center" role="group" aria-label="Confirmar eliminación">
                          <p className="flex-1">
                            ¿Eliminar esta cuenta? Los próximos desembolsos necesitarán otra cuenta registrada.
                          </p>
                          <div className="flex gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDeleteAccount(account.id)}
                              disabled={deletingId === account.id}
                              className="ubii-btn-danger"
                            >
                              {deletingId === account.id ? 'Eliminando…' : 'Eliminar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={deletingId === account.id}
                              className="ubii-btn-secondary"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {deleteError && (
              <p role="alert" className="ubii-notice-danger mt-3">
                {deleteError}
              </p>
            )}

            <p className="ubii-notice-info mt-4">
              <ShieldCheck className="w-4 h-4 text-ubii-accent shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
              <span>
                Las transferencias se realizan en bolívares a la tasa oficial BCV y solo hacia cuentas del titular:{' '}
                <strong className="font-semibold">
                  {user.name} ({user.ci})
                </strong>
                .
              </span>
            </p>
          </div>
        </div>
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
    </section>
  );
}
