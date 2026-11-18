/**
 * Ubii Lending - Almacenamiento local (offline-first)
 *
 * Dexie sobre IndexedDB. Es la fuente de verdad para las operaciones que el
 * prestamista captura en campo: si no hay red, el pago NO se pierde, queda
 * en una cola durable que se reintenta con backoff exponencial.
 *
 * Por que IndexedDB y no localStorage: soporta volumen transaccional, es
 * asincrono, y permite consultas indexadas. localStorage tiene un limite
 * de ~5MB sincrono y bloquea el hilo principal.
 */
import Dexie, { type Table } from 'dexie';

export interface QueuedOperation {
  /** Clave de idempotencia: unica por operacion. Evita el doble envio. */
  id?: number;
  /** Clave logica de idempotencia enviada al backend. */
  operationId: string;
  /** Tipo de operacion: 'payment_report' | 'field_collection' | ... */
  kind: string;
  /** Ruta del endpoint del backend. */
  endpoint: string;
  /** Metodo HTTP. */
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Cuerpo serializado de la peticion. */
  payload: Record<string, unknown>;
  /** Numero de intentos ya realizados. */
  attempts: number;
  /** Ultimo error registrado, para diagnostico en la UI. */
  lastError?: string | null;
  /** Timestamp de creacion (epoch ms). */
  createdAt: number;
  /** Proximo reintento permitido (epoch ms). */
  nextAttemptAt: number;
  /** Estado del ciclo de vida de la operacion. */
  status: 'pending' | 'syncing' | 'failed' | 'synced';
}

/**
 * Instantanea de la cartera del prestamista.
 *
 * Permite abrir la app sin red y ver la cartera, los prestatarios y las
 * cuotas vencidas tal como estaban en la ultima sincronizacion.
 */
export interface CachedPortfolio {
  id: string;
  fetchedAt: number;
  payload: unknown;
}

export interface CachedBorrower {
  id: string;
  profileId: string;
  fetchedAt: number;
  payload: unknown;
}

export interface CachedBorrowerDetail {
  profileId: string;
  fetchedAt: number;
  payload: unknown;
}

class UbiiDatabase extends Dexie {
  operations!: Table<QueuedOperation, number>;
  portfolio!: Table<CachedPortfolio, string>;
  borrowers!: Table<CachedBorrower, string>;
  borrowerDetails!: Table<CachedBorrowerDetail, string>;
  /** Metadatos sueltos (ultima sincronizacion, version de cache, ...). */
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor() {
    super('ubii_lending');

    this.version(1).stores({
      // operationId es unico: es la clave de idempotencia.
      operations: '++id, &operationId, kind, status, nextAttemptAt, createdAt',
      portfolio: 'id, fetchedAt',
      borrowers: 'id, profileId, fetchedAt',
      borrowerDetails: 'profileId, fetchedAt',
      meta: 'key',
    });
  }
}

export const db = new UbiiDatabase();

/**
 * Politica de reintento: backoff exponencial con jitter y tope de 5 intentos.
 *
 *   delay = min(1000ms * 2^intentos + jitter, 60000ms)
 *
 * Los errores no reintentables (4xx) no se reintentan: un 400 o un 403
 * significa que la peticion esta mal formationada o no autorizada, y
 * repetirla solo gastaria bateria. Se marcan como 'failed' para que el
 * usuario decida.
 */
export const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

export const MAX_ATTEMPTS = 5;
export const BASE_DELAY_MS = 1000;
export const MAX_DELAY_MS = 60_000;

export function computeBackoffMs(attempts: number): number {
  const exponential = BASE_DELAY_MS * Math.pow(2, attempts);
  const capped = Math.min(exponential, MAX_DELAY_MS);
  // Jitter del 50%: evita que muchas operaciones reintenten a la vez.
  const jitter = capped * 0.5 * Math.random();
  return Math.round(capped - capped * 0.25 + jitter);
}

/**
 * Genera una clave de idempotencia unica para una operacion.
 */
export function newOperationId(prefix = 'op'): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${random}`;
}

/**
 * Encola una operacion para envio posterior.
 *
 * Si ya existe una operacion con la misma clave logica, no se duplica:
 * eso es lo que hace idempotente la cola ante reintentos del usuario.
 */
export async function enqueueOperation(
  op: Omit<QueuedOperation, 'id' | 'attempts' | 'createdAt' | 'nextAttemptAt' | 'status'>
): Promise<QueuedOperation> {
  const existing = await db.operations.where('operationId').equals(op.operationId).first();
  if (existing) {
    return existing;
  }

  const now = Date.now();
  const record: QueuedOperation = {
    ...op,
    attempts: 0,
    createdAt: now,
    nextAttemptAt: now,
    status: 'pending',
  };

  const id = await db.operations.add(record);
  return { ...record, id };
}

/**
 * Operaciones pendientes listas para enviar (respetan el backoff).
 */
export async function getPendingOperations(): Promise<QueuedOperation[]> {
  const now = Date.now();
  const all = await db.operations
    .where('status')
    .anyOf('pending', 'failed')
    .toArray();

  return all
    .filter((op) => op.status === 'failed' ? op.attempts < MAX_ATTEMPTS : op.nextAttemptAt <= now)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function getPendingCount(): Promise<number> {
  return db.operations.where('status').anyOf('pending', 'failed').count();
}

/**
 * Marca una operacion como sincronizada y la elimina de la cola.
 */
export async function markSynced(id: number): Promise<void> {
  await db.operations.delete(id);
}

/**
 * Marca un fallo: incrementa intentos y calcula el siguiente reintento.
 * Si agota los intentos, queda en 'failed' y la UI lo muestra al usuario.
 */
export async function markFailed(
  id: number,
  error: string,
  retryable: boolean
): Promise<QueuedOperation | undefined> {
  const op = await db.operations.get(id);
  if (!op) return undefined;

  const attempts = op.attempts + 1;
  const exhausted = attempts >= MAX_ATTEMPTS;

  const updated: QueuedOperation = {
    ...op,
    attempts,
    lastError: error,
    status: retryable && !exhausted ? 'pending' : 'failed',
    nextAttemptAt: Date.now() + computeBackoffMs(attempts),
  };

  await db.operations.put(updated);
  return updated;
}

/**
 * Guarda una instantanea en cache con su marca de tiempo.
 */
export async function cacheSnapshot(
  table: Table<any, any>,
  key: string,
  payload: unknown,
  extra: Record<string, unknown> = {}
): Promise<void> {
  await table.put({ id: key, fetchedAt: Date.now(), payload, ...extra });
}

/**
 * Lee una instantanea de cache. Devuelve null si no hay o si es muy vieja.
 */
export async function readSnapshot<T>(
  table: Table<any, any>,
  key: string,
  maxAgeMs = 24 * 60 * 60 * 1000
): Promise<{ payload: T; fetchedAt: number } | null> {
  const row = await table.get(key);
  if (!row) return null;

  if (Date.now() - row.fetchedAt > maxAgeMs) return null;

  return { payload: row.payload as T, fetchedAt: row.fetchedAt };
}

/**
 * Limpia toda la cache local. Se usa al cerrar sesion, para que los datos
 * de un prestatario no queden en el dispositivo de otro.
 */
export async function clearLocalData(): Promise<void> {
  await Promise.all([
    db.operations.clear(),
    db.portfolio.clear(),
    db.borrowers.clear(),
    db.borrowerDetails.clear(),
    db.meta.clear(),
  ]);
}
