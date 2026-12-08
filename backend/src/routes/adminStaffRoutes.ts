import { Router, Request, Response } from 'express';
import { query } from '../config/db.js';
import { requirePermission } from '../middlewares/auth.js';
import { asyncHandler, AppError } from '../middlewares/errorHandler.js';
import { validateBody, validateUuidParams } from '../middlewares/validateRequest.js';
import { ApiResponse } from '../types/index.js';
import {
  StaffPermission,
  getPermissionCatalog,
  listStaffPermissions,
  setStaffPermission,
  upsertStaffMember,
} from '../services/permissionService.js';
import { createGoTrueUser, deleteGoTrueUser } from '../services/gotrueAdminService.js';

/**
 * Mesa de control del personal.
 *
 * Es la puerta que abre la capacidad de que la mesa de verificacion KYC
 * la operen MAS personas que el admin: se da de alta personal con el rol
 * `kyc_officer` y se conceden o quitan permisos concretos por persona.
 *
 * Todo el modulo exige el permiso `staff.manage`, que por defecto solo
 * tiene el admin (rol "*").
 */
export const adminStaffRouter = Router();

const VALID_ROLES = ['analyst', 'supervisor', 'collector', 'kyc_officer', 'admin'];

adminStaffRouter.use(requirePermission(StaffPermission.STAFF_MANAGE));

/**
 * GET /api/admin/staff
 * Listado del personal con su juego de permisos y sus excepciones.
 */
adminStaffRouter.get(
  '/',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const staff = await listStaffPermissions();

    const response: ApiResponse = {
      success: true,
      count: staff.length,
      data: staff,
    };

    res.json(response);
  })
);

/**
 * GET /api/admin/staff/catalog
 * Catalogo de permisos y permisos por defecto de cada rol.
 */
adminStaffRouter.get(
  '/catalog',
  asyncHandler(async (_req: Request, res: Response): Promise<void> => {
    const catalog = await getPermissionCatalog();

    const response: ApiResponse = {
      success: true,
      data: catalog,
    };

    res.json(response);
  })
);

/**
 * POST /api/admin/staff/:staffId/permissions
 * Concede (grant) o quita (revoke) un permiso a una persona concreta.
 *
 * El veto gana sobre el permiso del rol: sirve para separar funciones
 * (por ejemplo, que quien aprueba no pueda rechazar).
 */
adminStaffRouter.post(
  '/:staffId/permissions',
  validateUuidParams(['staffId']),
  validateBody(['permission', 'effect'], (body) => {
    if (!['grant', 'revoke'].includes(String(body.effect))) {
      return 'El efecto debe ser grant o revoke.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const staffId = String(req.params.staffId);
    const permission = String(req.body.permission);
    const effect = String(req.body.effect) as 'grant' | 'revoke';
    const note = req.body.note ? String(req.body.note) : undefined;

    const result = await setStaffPermission(
      staffId,
      permission,
      effect,
      req.actor!.authUserId,
      note
    );

    const response: ApiResponse = {
      success: true,
      message:
        effect === 'grant'
          ? `Permiso ${permission} otorgado.`
          : `Permiso ${permission} retirado.`,
      data: { staffId, permission, effect, effective: result.effective },
    };

    res.json(response);
  })
);

/**
 * PATCH /api/admin/staff/:staffId
 * Cambia el rol (o el estado) de un miembro del personal.
 *
 * Es lo que permite mover a alguien existente al puesto de la mesa de
 * verificacion KYC sin crear una cuenta nueva. Los permisos por rol se
 * recalculan solos; las excepciones por persona se conservan.
 */
adminStaffRouter.patch(
  '/:staffId',
  validateUuidParams(['staffId']),
  validateBody([], (body) => {
    if (body.role !== undefined && !VALID_ROLES.includes(String(body.role))) {
      return `Rol desconocido: ${body.role}. Use uno de ${VALID_ROLES.join(', ')}.`;
    }
    if (body.role === undefined && body.status === undefined) {
      return 'Indique el nuevo rol o el nuevo estado del personal.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const staffId = String(req.params.staffId);

    const current = await query(
      `SELECT id, auth_user_id, email, full_name, cedula_type, cedula_number,
              phone, role, branch_id, status
         FROM public.ubii_staff
        WHERE id = $1`,
      [staffId]
    );

    if (current.rowCount === 0) {
      throw new AppError('El personal indicado no existe.', 404);
    }

    const s = current.rows[0];
    const newRole = req.body.role ? String(req.body.role) : s.role;
    const newStatus = req.body.status ? String(req.body.status) : s.status;

    const result = await upsertStaffMember({
      authUserId: s.auth_user_id,
      email: s.email,
      fullName: s.full_name,
      cedulaType: s.cedula_type,
      cedulaNumber: s.cedula_number,
      phone: s.phone,
      role: newRole,
      branchId: s.branch_id,
      status: newStatus,
      // Sin excepciones: el juego por rol se recalcula y los permisos
      // concedidos o quitados a mano se conservan.
      permissions: {},
    });

    const response: ApiResponse = {
      success: true,
      message: `Rol actualizado a ${newRole}.`,
      data: result,
    };

    res.json(response);
  })
);

/**
 * POST /api/admin/staff
 * Alta de un miembro del personal con rol y permisos.
 *
 * Crea la cuenta de autenticacion y la fila de personal con el rol y las
 * excepciones indicadas. Si la escritura en la base falla, la cuenta de
 * autenticacion se revierte.
 */
adminStaffRouter.post(
  '/',
  validateBody(['email', 'password', 'fullName', 'cedulaNumber', 'role'], (body) => {
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return 'El correo electronico no tiene un formato valido.';
    }
    const password = String(body.password || '');
    if (password.length < 8) {
      return 'La contrasena debe tener al menos 8 caracteres.';
    }
    const role = String(body.role || '');
    if (!VALID_ROLES.includes(role)) {
      return `Rol desconocido: ${role}. Use uno de ${VALID_ROLES.join(', ')}.`;
    }
    const cedula = String(body.cedulaNumber || '').replace(/\D/g, '');
    if (cedula.length < 6 || cedula.length > 10) {
      return 'La cedula debe contener entre 6 y 10 digitos numericos.';
    }
    return null;
  }),
  asyncHandler(async (req: Request, res: Response): Promise<void> => {
    const email = String(req.body.email).trim().toLowerCase();
    const password = String(req.body.password);
    const fullName = String(req.body.fullName).trim();
    const cedulaType = String(req.body.cedulaType || 'V').toUpperCase();
    const cedulaNumber = String(req.body.cedulaNumber).replace(/\D/g, '');
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const role = String(req.body.role);
    const branchId = req.body.branchId ? String(req.body.branchId) : null;
    const permissions: Record<string, boolean> = req.body.permissions || {};

    const authUserId = await createGoTrueUser(email, password, {
      full_name: fullName,
      phone,
      cedula: `${cedulaType}-${cedulaNumber}`,
    });

    let result;
    try {
      result = await upsertStaffMember({
        authUserId,
        email,
        fullName,
        cedulaType,
        cedulaNumber,
        phone,
        role,
        branchId,
        permissions,
      });
    } catch (err: any) {
      await deleteGoTrueUser(authUserId);
      throw new AppError(err?.message || 'No se pudo registrar el miembro del personal.', 400);
    }

    res.status(201).json({
      success: true,
      message: `Miembro del personal creado con rol ${role}.`,
      data: result,
    });
  })
);
