/**
 * Ubii Lending - Motor de sincronizacion offline
 *
 * Patron: escritura optimista -> encolar -> sincronizar en segundo plano ->
 * consistencia eventual.
 *
 * El prestamista captura el pago en campo, con o sin senal. La UI responde
 * al instante (la operacion queda en la cola local), y el motor la empuja
 * al backend en cuanto hay red, con reintentos y backoff exponencial.
 *
 * La idempotencia es la pieza critica: cada operacion lleva una clave
 * logica unica que viaja al backend, de modo que reintentar el mismo pago
 * nunca genera un cobro duplicado.
 */
import {
  db,
  enqueueOperation,
  getPendingOperations,
  markFailed,
  markSynced,
  newOperationId,
  type QueuedOperation,
} from './localDb';
import { supabase } from './supabaseClient';
import { resolveBackendUrl } from './config';

const BACKEND_URL = resolveBackendUrl();

/** Notifica a la UI cuando cambia el estado de la cola. */
type QueueListener = (pending: number, failed: number) => void;

const listeners = new Set<QueueListener>();
let syncInFlight = false;
let onlineHandlerAttached = false;

export function subscribeToQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  void notifyListeners();
  return () => {
    listeners.delete(listener);
  };
}

async function notifyListeners(): Promise<void> {
  try {
    const pending = await db.operations.where('status').anyOf('pending', 'failed').count();
    const failed = await db.operations.where('status').equals('failed').count();
    listeners.forEach((l) => l(pending, failed));
  } catch (err) {
    console.warn('[sync] No se pudo notificar el estado de la cola:', err);
  }
}

/**
 * Token de sesion actual. Sin sesion no se puede sincronizar.
 */
async function getAccessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Encola una peticion que fallo por falta de red (no por error del servidor).
 *
 * Se usa en el camino feliz del pago: se intenta enviar; si la red no
 * responde, la operacion queda en la cola en lugar de perder el cobro.
 */
export async function queueRequest(
  kind: string,
  endpoint: string,
  method: QueuedOperation['method'],
  payload: Record<string, unknown>,
  operationId?: string
): Promise<QueuedOperation> {
  const op = await enqueueOperation({
    operationId: operationId || newOperationId(kind),
    kind,
    endpoint,
    method,
    payload,
  });

  // Intento inmediato: si hay red, se resuelve al instante.
  void flushQueue();
  return op;
}

/**
 * Intenta enviar una operacion concreta.
 */
async function pushOperation(op: QueuedOperation): Promise<boolean> {
  const token = await getAccessToken();
  if (!token) {
    await markFailed(op.id!, 'Sin sesion activa. Se reintentara al iniciar sesion.', true);
    return false;
  }

  try {
    const res = await fetch(`${BACKEND_URL}${op.endpoint}`, {
      method: op.method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': op.operationId,
      },
      body: JSON.stringify({ ...op.payload, idempotencyKey: op.operationId }),
    });

    if (res.ok) {
      await markSynced(op.id!);
      return true;
    }

    const bodyText = await res.text().catch(() => '');
    let message = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(bodyText);
      message = parsed.error || parsed.message || message;
    } catch {
      /* la respuesta no es JSON: se usa el status */
    }

    const retryable = RETRYABLE_STATUS.has(res.status) || res.status === 401;
    await markFailed(op.id!, message, retryable);
    return false;
  } catch (err: any) {
    // Error de red: siempre reintentable.
    await markFailed(op.id!, err?.message || 'Sin conexion a la red.', true);
    return false;
  }
}

import { RETRYABLE_STATUS } from './localDb';

/**
 * Vacia la cola: envia todas las operaciones pendientes que respetan su
 * backoff. Es idempotente: si una operacion ya fue enviada, no se reintenta.
 */
export async function flushQueue(): Promise<{ sent: number; failed: number }> {
  if (syncInFlight) return { sent: 0, failed: 0 };

  syncInFlight = true;
  let sent = 0;
  let failed = 0;

  try {
    const pending = await getPendingOperations();

    for (const op of pending) {
      const ok = await pushOperation(op);
      if (ok) sent++;
      else failed++;
    }
  } catch (err) {
    console.warn('[sync] Error durante el vaciado de la cola:', err);
  } finally {
    syncInFlight = false;
    await notifyListeners();
  }

  return { sent, failed };
}

/**
 * Intenta enviar una operacion especifica ahora (accion del usuario).
 */
export async function retryOperation(operationId: string): Promise<boolean> {
  const op = await db.operations.where('operationId').equals(operationId).first();
  if (!op) return false;

  await db.operations.update(op.id!, {
    status: 'pending',
    nextAttemptAt: 0,
    attempts: 0,
  });

  const refreshed = await db.operations.get(op.id!);
  return refreshed ? pushOperation(refreshed) : false;
}

/**
 * Descarta una operacion que el usuario no quiere enviar.
 */
export async function discardOperation(operationId: string): Promise<void> {
  const op = await db.operations.where('operationId').equals(operationId).first();
  if (op?.id) await db.operations.delete(op.id);
  await notifyListeners();
}

/**
 * Registra los listeners de red y el vaciado periodico.
 * Idempotente: puede llamarse varias veces sin duplicar handlers.
 */
export function startSyncEngine(): () => void {
  if (!onlineHandlerAttached) {
    onlineHandlerAttached = true;

    window.addEventListener('online', () => {
      console.log('[sync] Conexion recuperada. Vaciando la cola...');
      void flushQueue();
    });

    window.addEventListener('offline', () => {
      console.log('[sync] Sin conexion. Las operaciones se guardaran en cola.');
    });

    // Barrido periodico: cubre el caso en que la red vuelve sin evento 'online'.
    window.setInterval(() => {
      if (navigator.onLine) void flushQueue();
    }, 45_000);
  }

  void flushQueue();

  return () => {
    /* los listeners globales se mantienen: la app es de larga duracion */
  };
}
