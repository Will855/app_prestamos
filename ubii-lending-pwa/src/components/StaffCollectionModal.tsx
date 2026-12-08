import React, { useState } from 'react';
import { Banknote, Check, AlertTriangle, CloudOff, Smartphone, FileText, Loader2 } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';
import { formatDate } from '../utils/format';
import { useUbiiStaff } from '../hooks/useUbiiStaff';
import { queueRequest } from '../services/syncEngine';
import { newOperationId } from '../services/localDb';
import { staffService, type StaffLoan } from '../services/staffService';
import { formatUSD } from '../utils/format';

interface StaffCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  loan: StaffLoan | null;
  onToast?: (msg: string) => void;
  onCompleted?: () => void;
}

const fmt = formatUSD;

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
          `Cobranza de ${fmt(value)} guardada en el dispositivo. Se enviará sola cuando vuelva la señal.`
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
        onToast?.(`Cobranza de ${fmt(value)} registrada en ${loan.full_name}.`);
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
            `Sin conexión estable. Cobranza de ${fmt(value)} guardada para sincronizar automáticamente.`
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
      <ModalShell
        isOpen={isOpen}
        onClose={handleClose}
        title={done === 'queued' ? 'Cobranza guardada' : 'Cobranza registrada'}
        icon={
          done === 'queued' ? (
            <CloudOff className="w-5 h-5 text-ubii-warn" strokeWidth={1.75} />
          ) : (
            <Check className="w-5 h-5 text-ubii-ok" strokeWidth={2} />
          )
        }
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-body text-ubii-ink">
            {done === 'queued'
              ? 'Quedó en la cola del dispositivo. Se enviará automáticamente al recuperar la conexión.'
              : `Se aplicó a la cuota ${loan.next_installment_number} de ${loan.full_name}.`}
          </p>
          <button type="button" onClick={handleClose} className="ubii-btn-primary w-full">
            Entendido
          </button>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={handleClose}
      title="Registrar cobranza"
      subtitle={loan.full_name}
      icon={<Banknote className="w-5 h-5" strokeWidth={1.75} />}
    >
      <div className="space-y-4">
        {/* Resumen de la cuota */}
        <div className="ubii-inset-box p-3">
          <div className="flex items-center justify-between gap-3 text-meta text-ubii-muted">
            <span>Cuota {loan.next_installment_number}</span>
            <span>Vence {loan.next_due_date ? formatDate(loan.next_due_date) : '—'}</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-3">
            <span className="text-body font-semibold text-ubii-ink">Monto a cobrar</span>
            <span className="text-h1 ubii-num text-ubii-ink">{fmt(suggested)}</span>
          </div>
          {loan.remaining_amount > 0 && (
            <div className="mt-2 pt-2 border-t border-ubii-border flex items-center justify-between gap-3 text-meta">
              <span className="text-ubii-muted">Saldo total del crédito</span>
              <span className="ubii-num font-semibold text-ubii-ink">{fmt(loan.remaining_amount)}</span>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="collection-amount" className="ubii-label">
            Monto recibido
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-body font-semibold text-ubii-muted">$</span>
            <input
              id="collection-amount"
              name="amount"
              type="number"
              inputMode="decimal"
              autoComplete="off"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={suggested.toFixed(2)}
              className="ubii-input pl-7 text-h2 ubii-num"
            />
          </div>
          {suggested > 0 && (
            <button
              type="button"
              onClick={() => setAmount(suggested.toFixed(2))}
              className="ubii-btn-ghost -ml-3 mt-1 min-h-0 py-1"
            >
              <span className="ubii-num">Usar el monto exacto ({fmt(suggested)})</span>
            </button>
          )}
        </div>

        <div>
          <span id="collection-method-label" className="ubii-label">
            Método de pago
          </span>
          <div role="group" aria-labelledby="collection-method-label" className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'efectivo_campo', label: 'Efectivo en campo', icon: Banknote },
                { id: 'pago_movil', label: 'Pago Móvil', icon: Smartphone },
                { id: 'transferencia', label: 'Transferencia', icon: FileText },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = method === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethod(m.id)}
                  aria-pressed={active}
                  className={`min-h-[64px] px-2 py-2 rounded-md border flex flex-col items-center justify-center gap-1.5 text-center transition-colors duration-150 ease-ubii ${
                    active
                      ? 'bg-ubii-inset border-ubii-accent text-ubii-accent'
                      : 'bg-ubii-surface border-ubii-border text-ubii-ink hover:bg-ubii-inset/60'
                  }`}
                >
                  <Icon className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                  <span className="text-meta font-semibold leading-tight">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="collection-reference" className="ubii-label">
            Referencia bancaria (opcional)
          </label>
          <input
            id="collection-reference"
            name="reference"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Si pagó por Pago Móvil o transferencia"
            className="ubii-input"
          />
        </div>

        <div>
          <label htmlFor="collection-notes" className="ubii-label">
            Notas de la visita (opcional)
          </label>
          <textarea
            id="collection-notes"
            name="notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Pago parcial, compromiso de pago…"
            className="ubii-input h-auto py-2 resize-none"
          />
        </div>

        {!navigator.onLine && (
          <p className="ubii-notice-warn">
            <CloudOff className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
            <span>
              Sin conexión. La cobranza se guardará en el dispositivo y se enviará sola al recuperar la señal.
            </span>
          </p>
        )}

        {error && (
          <p role="alert" className="ubii-notice-danger">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}

        <button type="button" onClick={handleSubmit} disabled={isSubmitting} className="ubii-btn-primary w-full">
          {isSubmitting ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              <span>Registrando…</span>
            </>
          ) : (
            <>
              <Check className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              <span>Registrar cobranza</span>
            </>
          )}
        </button>

        {staff.queuePending > 0 && (
          <p className="text-meta text-ubii-muted text-center">
            {staff.queuePending} {staff.queuePending === 1 ? 'operación espera' : 'operaciones esperan'} envío
          </p>
        )}
      </div>
    </ModalShell>
  );
}
