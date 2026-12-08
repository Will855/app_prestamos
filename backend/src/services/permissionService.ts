import { query } from '../config/db.js';

/**
 * Permisos del personal.
 *
 * El catalogo vive en DATOS (fila `staff_permissions` de
 * `ubii_lending_rules`), no aqui: esta lista es la copia que el backend
 * conoce para poder pedir un permiso concreto en una ruta. Si el negocio
 * anade un permiso nuevo, se anade en la regla y la ruta pide la cadena.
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

export interface EffectivePermissions {
  staffId: string;
  role: string | null;
  permissions: string[];
  granted: string[];
  revoked: string[];
}

export interface StaffPermissionRow {
  staff_id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  permissions: string[];
  granted: string[];
  revoked: string[];
}

export interface PermissionCatalog {
  catalog: Record<string, string>;
  roles: Record<string, string[]>;
}

/**
 * Permisos efectivos de un miembro del personal.
 *
 * La resolucion la hace la base (`get_ubii_staff_permissions`): permisos
 * del rol + excepciones por usuario, con el veto por encima de todo.
 */
export async function getEffectivePermissions(staffId: string): Promise<EffectivePermissions> {
  const res = await query<{ p: EffectivePermissions }>(
    `SELECT public.get_ubii_staff_permissions($1) AS p`,
    [staffId]
  );

  const row = res.rows[0]?.p;
  return {
    staffId,
    role: row?.role ?? null,
    permissions: Array.isArray(row?.permissions) ? row!.permissions : [],
    granted: Array.isArray(row?.granted) ? row!.granted : [],
    revoked: Array.isArray(row?.revoked) ? row!.revoked : [],
  };
}

/**
 * Catalogos de permisos por rol (para la mesa de control del admin).
 */
export async function getPermissionCatalog(): Promise<PermissionCatalog> {
  const res = await query<{ payload: PermissionCatalog }>(
    `SELECT payload FROM public.ubii_lending_rules WHERE id = 'staff_permissions'`
  );

  const payload = res.rows[0]?.payload;
  return {
    catalog: payload?.catalog ?? {},
    roles: payload?.roles ?? {},
  };
}

/**
 * Listado del personal con su juego de permisos y sus excepciones.
 */
export async function listStaffPermissions(): Promise<StaffPermissionRow[]> {
  const res = await query<{
    staff_id: string;
    email: string;
    full_name: string;
    role: string;
    status: string;
    permissions: string[];
    granted: string[];
    revoked: string[];
  }>(
    `SELECT staff_id, email, full_name, role, status, permissions, granted, revoked
       FROM public.list_ubii_staff_permissions()`
  );

  return res.rows.map((r) => ({
    ...r,
    permissions: Array.isArray(r.permissions) ? r.permissions : [],
    granted: Array.isArray(r.granted) ? r.granted : [],
    revoked: Array.isArray(r.revoked) ? r.revoked : [],
  }));
}

/**
 * Concede o quita un permiso a una persona concreta.
 */
export async function setStaffPermission(
  staffId: string,
  permission: string,
  effect: 'grant' | 'revoke',
  actorAuthUserId: string | null,
  note?: string
): Promise<{ success: boolean; effective: string[] }> {
  const res = await query<{ r: { success: boolean; effective: string[] } }>(
    `SELECT public.set_ubii_staff_permission($1, $2, $3, $4, $5) AS r`,
    [staffId, permission, effect, actorAuthUserId, note ?? null]
  );

  const r = res.rows[0]?.r;
  return {
    success: Boolean(r?.success),
    effective: Array.isArray(r?.effective) ? r!.effective : [],
  };
}

export interface UpsertStaffMemberInput {
  authUserId: string | null;
  email: string;
  fullName: string;
  cedulaType?: string;
  cedulaNumber: string;
  phone?: string | null;
  role: string;
  branchId?: string | null;
  status?: string;
  permissions?: Record<string, boolean>;
}

/**
 * Alta (o actualizacion) de un miembro del personal con rol y permisos.
 */
export async function upsertStaffMember(input: UpsertStaffMemberInput): Promise<{
  staffId: string;
  effective: EffectivePermissions;
}> {
  const res = await query<{ r: { staff_id: string; effective: EffectivePermissions } }>(
    `SELECT public.upsert_ubii_staff_member($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) AS r`,
    [
      input.authUserId,
      input.email,
      input.fullName,
      input.cedulaType ?? 'V',
      input.cedulaNumber,
      input.phone ?? null,
      input.role,
      input.branchId ?? null,
      input.status ?? 'active',
      JSON.stringify(input.permissions ?? {}),
    ]
  );

  const r = res.rows[0]?.r;
  return {
    staffId: r?.staff_id ?? '',
    effective: {
      staffId: r?.staff_id ?? '',
      role: r?.effective?.role ?? null,
      permissions: r?.effective?.permissions ?? [],
      granted: r?.effective?.granted ?? [],
      revoked: r?.effective?.revoked ?? [],
    },
  };
}
