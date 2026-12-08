/**
 * Ubii Lending - Permisos del personal.
 *
 * El catalogo autoritativo vive en la base (fila `staff_permissions` de
 * `ubii_lending_rules`). Aqui esta la copia que la PWA usa para decidir que
 * botones dibujar: el backend es quien valida de verdad, asi que esta lista
 * es solo la capa cosmetica (evitar mostrar un boton que va a fallar).
 */
export const StaffPermission = {
  KYC_PENDING_READ: 'kyc.pending.read',
  KYC_APPROVE: 'kyc.approve',
  KYC_REJECT: 'kyc.reject',
  PAYMENTS_PENDING_READ: 'payments.pending.read',
  PAYMENTS_APPROVE: 'payments.approve',
  PAYMENTS_REJECT: 'payments.reject',
  LOANS_DISBURSE: 'loans.disburse',
  STAFF_PORTFOLIO: 'staff.portfolio',
  STAFF_MANAGE: 'staff.manage',
  GAMIFICATION_MANAGE: 'gamification.manage',
  JOBS_MANAGE: 'jobs.manage',
  EMAIL_SEND: 'email.send',
  FRAPPE_SYNC: 'frappe.sync',
} as const;

export type StaffPermissionName = (typeof StaffPermission)[keyof typeof StaffPermission];

/** Etiquetas legibles para la mesa de control del admin. */
export const STAFF_PERMISSION_LABELS: Record<string, string> = {
  'kyc.pending.read': 'Ver bandeja KYC',
  'kyc.approve': 'Aprobar KYC',
  'kyc.reject': 'Rechazar KYC',
  'payments.pending.read': 'Ver pagos por conciliar',
  'payments.approve': 'Aprobar pagos',
  'payments.reject': 'Rechazar pagos',
  'loans.disburse': 'Desembolsar creditos',
  'staff.portfolio': 'Operar la cartera',
  'staff.manage': 'Administrar personal y permisos',
  'gamification.manage': 'Editar reglas de gamificacion',
  'jobs.manage': 'Operar jobs programados',
  'email.send': 'Enviar correos',
  'frappe.sync': 'Sincronizar con Frappe',
};

export const STAFF_ROLE_LABELS: Record<string, string> = {
  analyst: 'Analista',
  supervisor: 'Supervisor',
  collector: 'Cobranza',
  kyc_officer: 'Oficial de KYC',
  admin: 'Administrador',
};

export function hasPermission(permissions: string[] | undefined, permission: string): boolean {
  return Array.isArray(permissions) && permissions.includes(permission);
}
