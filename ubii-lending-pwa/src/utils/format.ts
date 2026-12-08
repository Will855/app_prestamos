/**
 * Formato unico de cifras de la PWA.
 *
 * Todo monto (USD, Bs., tasa BCV, cuotas, puntos) pasa por aqui con
 * `Intl.NumberFormat('es-VE')`: la misma cifra se ve igual en la Libreta,
 * en la hoja de cobro y en los avisos. No se usa `toFixed` para dinero.
 */
const moneyFormatter = new Intl.NumberFormat('es-VE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const integerFormatter = new Intl.NumberFormat('es-VE', {
  maximumFractionDigits: 0,
});

const dateFormatter = new Intl.DateTimeFormat('es-VE', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const toNumber = (value: number | string | null | undefined): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** 1234.5 -> "1.234,50" */
export const formatAmount = (value: number | string | null | undefined): string =>
  moneyFormatter.format(toNumber(value));

/** 1234.5 -> "$1.234,50" */
export const formatUSD = (value: number | string | null | undefined): string =>
  `$${formatAmount(value)}`;

/** 1234.5 -> "Bs. 1.234,50" */
export const formatVES = (value: number | string | null | undefined): string =>
  `Bs. ${formatAmount(value)}`;

/** 1234 -> "1.234" */
export const formatCount = (value: number | string | null | undefined): string =>
  integerFormatter.format(toNumber(value));

/** Fecha corta en espanol venezolano; devuelve el valor original si no es fecha. */
export const formatDate = (value: string | number | Date | null | undefined): string => {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return dateFormatter.format(date);
};

/** Iniciales para el avatar del titular. */
export const initials = (name: string): string =>
  name
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
