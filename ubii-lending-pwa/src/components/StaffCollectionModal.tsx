import React, { useState } from 'react';
import { X, Banknote, Check, AlertTriangle, CloudOff, Smartphone, FileText } from 'lucide-react';
import { useUbiiStaff } from '../hooks/useUbiiStaff';
import { queueRequest } from '../services/syncEngine';
import { newOperationId } from '../services/localDb';
import { staffService, type StaffLoan } from '../services/staffService';

interface StaffCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  loan: StaffLoan | null;
  onToast?: (msg: string) => void;
  onCompleted?: () => void;
}

const fmt = (n: number | string | undefined | null): string =>
  `$${Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Registro de cobranza en campo.
 *
 * El prestamista esta lejos de una sucursal y a veces sin senal. El pago se
 * guarda primero en la cola local (IndexedDB) con clave de idempotencia, y
 * el motor lo envia al backend cuando hay red. Nunca se pierde un cobro.
 */
export function StaffCollectionModal({
  isOpen,
  onClose,
  loan,
  onToast,
  onCompleted,
}: StaffCollectionModalProps) {
  const staff = useUbiiStaff({ onToast });

  const [amount, setAmount] = useState<string>('');
  const [method, setMethod] = useState<'efectivo_campo' | 'pago_movil' | 'transferencia'>(
    'efectivo_campo'
  );
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'queued' | 'sent' | null>(null);

  if (!isOpen || !loan) return null;

  const suggested = Number(loan.next_amount || 0);
  const installmentId = loan.next_installment_id;

  const handleSubmit = async () => {
    setError(null);

    const value = Number(amount);
    if (!installmentId) {
      setError('Este credito no tiene una cuota pendiente para cobrar.');
      return;
    }
    if (isNaN(value) || value <= 0) {
      setError('Ingresa un monto mayor a 0.');
      return;
    }
    if (value > suggested + 0.01) {
      setError(
        `El monto supera el saldo de la cuota de ${fmt(suggested)}.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      // La cobranza se registra sobre la CUOTA (installmentId) con clave de
      // idempotencia. En linea esperamos confirmacion del servidor antes de
      // mostrar exito; solo encolamos si no hay red.
      const operationId = newOperationId('col');

      if (!navigator.onLine) {
        await queueRequest(
          'field_collection',
          '/staff/collections',
          'POST',
          {
            installmentId,
            amount: value,
            method,
            notes: notes || null,
            reference: reference || null,
            idempotencyKey: operationId,
          },
          operationId
        );
        setDone('queued');
        onToast?.(
          `📡 Cobranza de ${fmt(value)} guardada en el dispositivo. Se enviara sola cuando vuelva la senal.`
        );
        onCompleted?.();
        return;
      }

      try {
        await staffService.registerCollection({
          installmentId,
          amount: value,
          method,
          notes: notes || null,
          reference: reference || null,
          idempotencyKey: operationId,
        });
        setDone('sent');
        onToast?.(`✅ Cobranza de ${fmt(value)} registrada en ${loan.full_name}.`);
        onCompleted?.();
      } catch (reqErr: any) {
        if (reqErr instanceof TypeError || !navigator.onLine) {
          await queueRequest(
            'field_collection',
            '/staff/collections',
            'POST',
            {
              installmentId,
              amount: value,
              method,
              notes: notes || null,
              reference: reference || null,
              idempotencyKey: operationId,
            },
            operationId
          );
          setDone('queued');
          onToast?.(
            `📡 Sin conexion estable. Cobranza de ${fmt(value)} guardada para sincronizar automaticamente.`
          );
          onCompleted?.();
          return;
        }
        throw reqErr;
      }
    } catch (err: any) {
      setError(err?.message || 'No se pudo registrar la cobranza.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setAmount('');
    setReference('');
    setNotes('');
    setError(null);
    setDone(null);
    onClose();
  };

  if (done) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
        <div className="w-full max-w-sm bg-ubii-card border border-ubii-border rounded-3xl p-6 text-center space-y-4 animate-scale-up">
          <div className="w-14 h-14 rounded-2xl bg-ubii-emerald/20 flex items-center justify-center mx-auto">
            {done === 'queued' ? (
              <CloudOff className="w-7 h-7 text-amber-400" />
            ) : (
              <Check className="w-7 h-7 text-ubii-emerald" />
            )}
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {done === 'queued' ? 'Cobranza guardada' : 'Cobranza registrada'}
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              {done === 'queued'
                ? 'Quedo en la cola del dispositivo. Se enviara automaticamente al recuperar la conexion.'
                : `Se aplico a la cuota #${loan.next_installment_number} de ${loan.full_name}.`}
            </p>
          </div>
          <button
            onClick={handleClose}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-xs"
          >
            Entendido
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-md bg-ubii-card border border-ubii-border rounded-t-[32px] sm:rounded-3xl p-6 text-white shadow-2xl max-h-[92vh] overflow-y-auto no-scrollbar animate-slide-up">
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-4 sm:hidden" />

        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-ubii-emerald/20 flex items-center justify-center">
              <Banknote className="w-4 h-4 text-ubii-emerald" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Registrar Cobranza</h2>
              <span className="text-xs text-slate-400">{loan.full_name}</span>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Resumen de la cuota */}
        <div className="p-4 rounded-2xl bg-ubii-cardElevated border border-white/5 mb-4">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Cuota #{loan.next_installment_number}</span>
            <span className="text-slate-400">
              Vence {loan.next_due_date ? new Date(loan.next_due_date).toLocaleDateString('es-VE') : '-'}
            </span>
          </div>
          <div className="flex items-center justify-between mt-2">
            <span className="text-xs font-bold text-white">Monto a cobrar</span>
            <span className="text-xl font-black text-ubii-emerald">{fmt(suggested)}</span>
          </div>
          {loan.remaining_amount > 0 && (
            <div className="flex items-center justify-between text-[11px] mt-2 pt-2 border-t border-white/5">
              <span className="text-slate-500">Saldo total del credito</span>
              <span className="font-bold text-slate-300">{fmt(loan.remaining_amount)}</span>
            </div>
          )}
        </div>

        {/* Monto recibido */}
        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Monto recibido
          </label>
          <div className="relative">
            <span className="absolute inset-y-0 left-3.5 flex items-center text-slate-400 font-bold text-sm">
              $
            </span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={suggested.toFixed(2)}
              className="w-full bg-ubii-cardElevated border border-white/10 rounded-2xl pl-8 pr-4 py-3.5 text-lg font-bold text-white placeholder-slate-600 focus:outline-none focus:border-ubii-cyan/50"
            />
          </div>
          {suggested > 0 && (
            <button
              onClick={() => setAmount(suggested.toFixed(2))}
              className="mt-2 text-[11px] font-bold text-ubii-cyan hover:underline"
            >
              Usar el monto exacto ({fmt(suggested)})
            </button>
          )}
        </div>

        {/* Metodo de pago */}
        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Metodo de pago
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'efectivo_campo', label: 'Efectivo', icon: Banknote },
                { id: 'pago_movil', label: 'Pago Movil', icon: Smartphone },
                { id: 'transferencia', label: 'Transfer.', icon: FileText },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = method === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setMethod(m.id)}
                  className={`py-2.5 rounded-2xl border flex flex-col items-center gap-1 transition ${
                    active
                      ? 'bg-ubii-cyan/15 border-ubii-cyan/40 text-ubii-cyan'
                      : 'bg-ubii-cardElevated border-white/5 text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-[10px] font-bold">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Referencia */}
        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Referencia bancaria (opcional)
          </label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Si pago por pago movil o transferencia"
            className="w-full bg-ubii-cardElevated border border-white/10 rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-ubii-cyan/50"
          />
        </div>

        {/* Notas */}
        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-300 mb-1.5">
            Notas de la visita (opcional)
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Ej: pago parcial, promised a la promesa..."
            className="w-full bg-ubii-cardElevated border border-white/10 rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-ubii-cyan/50 resize-none"
          />
        </div>

        {/* Aviso offline */}
        {!navigator.onLine && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2 text-[11px] text-amber-300 mb-4">
            <CloudOff className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>
              Sin conexion. La cobranza se guardara en el dispositivo y se enviara sola al recuperar la
              senal.
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2 text-[11px] text-rose-300 mb-4">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          onClick={handleSubmit}
          disabled={isSubmitting}
          className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-ubii-purple to-ubii-cyan text-black font-extrabold text-xs flex items-center justify-center gap-2 hover:opacity-95 transition disabled:opacity-50"
        >
          {isSubmitting ? (
            <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
          ) : (
            <>
              <Check className="w-4 h-4" />
              <span>Registrar Cobranza</span>
            </>
          )}
        </button>

        {staff.queuePending > 0 && (
          <p className="text-[10px] text-slate-500 text-center mt-3">
            {staff.queuePending} operacion(es) esperando envio
          </p>
        )}
      </div>
    </div>
  );
}
