-- ============================================================================
-- UBII LENDING - MIGRACION: MESA DE CONTROL KYC CON ROL PROPIO Y PERMISOS
--                   GRANULARES POR USUARIO
-- Fecha: 2026-12-02
-- ----------------------------------------------------------------------------
-- Fusion Will855/ramiro -> main: era 019_staff_kyc_permissions en la rama
-- Will855/ramiro; se renumera a 022 para que la secuencia quede consecutiva.
-- ----------------------------------------------------------------------------
-- Hallazgo:
--
--   La mesa de control KYC era un bloque cerrado: solo el admin podia
--   operarla en serio, y el resto del equipo entrava por la lista fija de roles
--   ('analyst','supervisor','admin'). Eso tiene dos problemas:
--
--   1. No hay forma de que la mesa de control KYC sea operada por mas de
--      una persona sin abrirle TODOS los permisos de una vez (el admin).
--   2. No hay separacion de funciones fina: un prestamista (analyst) puede
--      aprobar y rechazar identidades, y no se puede quitarle solo una de
--      las dos cosas sin cambiarle el rol entero.
--
-- Correccion:
--
--   1. Rol nuevo `kyc_officer`: existe para operar la mesa de verificacion
--      de identidad y NADA mas. No origina creditos, no cobra, no
--      concilia pagos, no ve la cartera.
--
--   2. Permisos granulares: cada operacion sensible tiene un permiso
--      (`kyc.approve`, `payments.reject`, `loans.disburse`...). Los
--      permisos por defecto de cada rol viven en DATOS (tabla
--      `ubii_lending_rules`, fila `staff_permissions`), igual que el interes
--      o la alicuota de IGTF: el negocio los cambia sin tocar codigo.
--
--   3. Excepciones por usuario: la tabla `ubii_staff_permission_overrides`
--      permite conceder (`grant`) o quitar (`revoke`) un permiso concreto a
--      una persona concreta. El veto (`revoke`) SIEMPRE gana sobre el
--      permiso del rol y sobre el `grant` de ese mismo usuario.
--
--   4. Resolucion en SQL: `public.get_ubii_staff_permissions(staff_id)`
--      devuelve el juego efectivo. El backend lo consulta una vez por
--      peticion y el middleware `requirePermission` decide.
--
-- Compatibilidad (NO cambia el comportamiento observable de hoy):
--   - admin      -> todo ("*")
--   - supervisor -> KYC + pagos + desembolso + cartera + Frappe
--   - analyst    -> identico a supervisor (es lo que ya podia hacer)
--   - collector  -> solo cartera y cobranza (NO KYC, NO pagos, NO Frappe)
--   - kyc_officer (nuevo) -> solo KYC
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Rol nuevo en la tabla de personal
--
--    Se RECONSTRUYE el CHECK en vez de alterarlo: en Postgres un CHECK no
--    se puede ampliar, hay que quitarlo y ponerlo de nuevo. La lista
--    incluye el rol nuevo conservando el orden logico de la jerarquia.
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_staff
    DROP CONSTRAINT IF EXISTS ubii_staff_role_check;

ALTER TABLE public.ubii_staff
    ADD CONSTRAINT ubii_staff_role_check
    CHECK (role::text = ANY (ARRAY['analyst','supervisor','collector','kyc_officer','admin']));

COMMENT ON COLUMN public.ubii_staff.role IS
    'Rol del personal: analyst (prestamista), supervisor (mesa de control), collector (cobranza), kyc_officer (mesa de verificacion de identidad), admin (administrador). El alcance real lo define el juego de permisos, no el rol.';

-- ----------------------------------------------------------------------------
-- 2. Excepciones por usuario (grant / revoke)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ubii_staff_permission_overrides (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id    UUID NOT NULL REFERENCES public.ubii_staff(id) ON DELETE CASCADE,
    permission  VARCHAR(60) NOT NULL,
    effect      VARCHAR(10) NOT NULL DEFAULT 'grant',
    granted_by  UUID,
    note        TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ubii_staff_permission_overrides_effect_check
        CHECK (effect IN ('grant','revoke')),
    CONSTRAINT ubii_staff_permission_overrides_unique
        UNIQUE (staff_id, permission)
);

COMMENT ON TABLE public.ubii_staff_permission_overrides IS
    'Excepciones de permisos por persona. El veto (revoke) gana sobre el permiso por rol y sobre el grant del mismo usuario.';

CREATE INDEX IF NOT EXISTS idx_ubii_staff_permission_overrides_staff
    ON public.ubii_staff_permission_overrides(staff_id);

-- ----------------------------------------------------------------------------
-- 3. Catalogo de permisos y permisos por rol (regla de negocio en DATOS)
--
--    El catalogo es la lista de permisos que existen. Los permisos por rol
--    son los valores por defecto. "*" significa "todo el catalogo".
-- ----------------------------------------------------------------------------

INSERT INTO public.ubii_lending_rules (id, payload, description) VALUES
  ('staff_permissions',
   '{
     "catalog": {
       "kyc.pending.read":   "Ver la bandeja de verificaciones de identidad pendientes",
       "kyc.approve":        "Aprobar verificaciones de identidad",
       "kyc.reject":         "Rechazar verificaciones de identidad",
       "payments.pending.read": "Ver la bandeja de pagos por conciliar",
       "payments.approve":      "Aprobar pagos por conciliar",
       "payments.reject":       "Rechazar pagos por conciliar",
       "loans.disburse":        "Desembolsar creditos",
       "staff.portfolio":       "Operar la cartera: prestamos, cobranzas, morosidad y auditoria",
       "staff.manage":          "Administrar al personal de mesa y sus permisos",
       "jobs.manage":           "Operar los jobs programados de la plataforma",
       "email.send":            "Enviar correos de la plataforma",
       "frappe.sync":           "Sincronizar con Frappe/ERPNext"
     },
     "roles": {
       "admin":       ["*"],
       "supervisor":  ["kyc.pending.read","kyc.approve","kyc.reject","payments.pending.read","payments.approve","payments.reject","loans.disburse","staff.portfolio","frappe.sync"],
       "analyst":     ["kyc.pending.read","kyc.approve","kyc.reject","payments.pending.read","payments.approve","payments.reject","loans.disburse","staff.portfolio","frappe.sync"],
       "collector":   ["staff.portfolio"],
       "kyc_officer": ["kyc.pending.read","kyc.approve","kyc.reject"]
     }
   }'::jsonb,
   'Catalogo de permisos del personal y permisos por defecto de cada rol. Los permisos efectivos por persona son los del rol mas las excepciones de ubii_staff_permission_overrides (el veto gana).')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 4. Resolucion del juego efectivo de permisos
--
--    Devuelve el rol, los permisos efectivos y las excepciones aplicadas.
--    Es la UNICA fuente de verdad: el backend no decide permisos, los
--    consulta.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_ubii_staff_permissions(p_staff_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_role       VARCHAR(30);
    v_payload    JSONB := '{}'::jsonb;
    v_catalog    JSONB := '{}'::jsonb;
    v_role_perms JSONB := '[]'::jsonb;
    v_base       TEXT[] := '{}';
    v_grants     TEXT[] := '{}';
    v_revokes    TEXT[] := '{}';
    v_effective  TEXT[] := '{}';
BEGIN
    SELECT s.role INTO v_role
      FROM public.ubii_staff s
     WHERE s.id = p_staff_id
       AND s.status = 'active';

    IF v_role IS NULL THEN
        RETURN jsonb_build_object(
            'staff_id', p_staff_id,
            'role', NULL,
            'permissions', '[]'::jsonb,
            'granted', '[]'::jsonb,
            'revoked', '[]'::jsonb
        );
    END IF;

    -- El payload completo guarda DOS cosas: el catalogo de permisos y los
    -- permisos por rol. Se leen de la misma fila, sin sobrescribirse.
    SELECT payload INTO v_payload
      FROM public.ubii_lending_rules
     WHERE id = 'staff_permissions';

    v_catalog    := COALESCE(v_payload -> 'catalog', '{}'::jsonb);
    v_role_perms := COALESCE(v_payload -> 'roles' -> v_role, '[]'::jsonb);

    IF v_role_perms ? '*' THEN
        SELECT ARRAY(SELECT jsonb_object_keys(v_catalog)) INTO v_base;
    ELSE
        SELECT ARRAY(SELECT jsonb_array_elements_text(v_role_perms)) INTO v_base;
    END IF;

    SELECT COALESCE(ARRAY(
               SELECT o.permission
                 FROM public.ubii_staff_permission_overrides o
                WHERE o.staff_id = p_staff_id
                  AND o.effect = 'grant'), '{}')
      INTO v_grants;

    SELECT COALESCE(ARRAY(
               SELECT o.permission
                 FROM public.ubii_staff_permission_overrides o
                WHERE o.staff_id = p_staff_id
                  AND o.effect = 'revoke'), '{}')
      INTO v_revokes;

    -- El veto gana sobre el permiso por rol y sobre el grant del mismo
    -- usuario: es la separacion de funciones (nadie se auto-concede).
    SELECT ARRAY(
               SELECT DISTINCT p
                 FROM (
                       SELECT unnest(v_base) AS p
                       UNION ALL
                       SELECT unnest(v_grants)
                      ) s
                WHERE p <> ALL(v_revokes))
      INTO v_effective;

    RETURN jsonb_build_object(
        'staff_id', p_staff_id,
        'role', v_role,
        'permissions', to_jsonb(v_effective),
        'granted', to_jsonb(v_grants),
        'revoked', to_jsonb(v_revokes)
    );
END;
$function$;

COMMENT ON FUNCTION public.get_ubii_staff_permissions(UUID) IS
    'Permisos efectivos de un miembro del personal: permisos de su rol mas las excepciones por usuario. El veto gana.';

-- ----------------------------------------------------------------------------
-- 5. Conceder / quitar un permiso a una persona
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_ubii_staff_permission(
    p_staff_id   UUID,
    p_permission VARCHAR(60),
    p_effect     VARCHAR(10),
    p_actor      UUID DEFAULT NULL,
    p_note       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_catalog JSONB := '{}'::jsonb;
    v_old     JSONB;
    v_result  JSONB;
BEGIN
    SELECT COALESCE(payload -> 'catalog', '{}'::jsonb) INTO v_catalog
      FROM public.ubii_lending_rules
     WHERE id = 'staff_permissions';

    IF v_catalog IS NULL OR NOT (v_catalog ? p_permission) THEN
        RAISE EXCEPTION 'Permiso desconocido: %', p_permission USING ERRCODE = '22023';
    END IF;

    IF p_effect IS NULL OR p_effect NOT IN ('grant','revoke') THEN
        RAISE EXCEPTION 'Efecto invalido: %', p_effect USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.ubii_staff s WHERE s.id = p_staff_id) THEN
        RAISE EXCEPTION 'El personal indicado no existe.' USING ERRCODE = '22023';
    END IF;

    SELECT jsonb_build_object('permission', o.permission, 'effect', o.effect)
      INTO v_old
      FROM public.ubii_staff_permission_overrides o
     WHERE o.staff_id = p_staff_id
       AND o.permission = p_permission;

    INSERT INTO public.ubii_staff_permission_overrides
        (staff_id, permission, effect, granted_by, note, updated_at)
    VALUES (p_staff_id, p_permission, p_effect, p_actor, p_note, NOW())
    ON CONFLICT (staff_id, permission) DO UPDATE
        SET effect     = EXCLUDED.effect,
            granted_by = EXCLUDED.granted_by,
            note       = EXCLUDED.note,
            updated_at = NOW();

    PERFORM public.log_ubii_audit(
        'STAFF_PERMISSION_CHANGE',
        'staff',
        p_actor,
        NULL,
        'ubii_staff',
        p_staff_id,
        v_old,
        jsonb_build_object('permission', p_permission, 'effect', p_effect, 'note', p_note)
    );

    v_result := public.get_ubii_staff_permissions(p_staff_id);

    RETURN jsonb_build_object(
        'success', TRUE,
        'staff_id', p_staff_id,
        'permission', p_permission,
        'effect', p_effect,
        'effective', COALESCE(v_result -> 'permissions', '[]'::jsonb)
    );
END;
$function$;

-- ----------------------------------------------------------------------------
-- 6. Listado del personal con su juego de permisos (para la mesa de control)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.list_ubii_staff_permissions()
RETURNS TABLE (
    staff_id   UUID,
    email      VARCHAR,
    full_name  VARCHAR,
    role       VARCHAR,
    status     VARCHAR,
    permissions JSONB,
    granted    JSONB,
    revoked    JSONB
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    RETURN QUERY
    SELECT s.id,
           s.email,
           s.full_name,
           s.role,
           s.status,
           COALESCE(p -> 'permissions', '[]'::jsonb),
           COALESCE(p -> 'granted', '[]'::jsonb),
           COALESCE(p -> 'revoked', '[]'::jsonb)
      FROM public.ubii_staff s
      CROSS JOIN LATERAL public.get_ubii_staff_permissions(s.id) AS p
     ORDER BY s.created_at ASC;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 7. Alta / baja de un miembro del personal con rol y permisos
--
--    El alta la hace el backend (crea la cuenta de auth y luego llama a
--    esta RPC). Aqui solo se escribe ubii_staff y sus excepciones.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.upsert_ubii_staff_member(
    p_auth_user_id  UUID,
    p_email         VARCHAR(120),
    p_full_name     VARCHAR(120),
    p_cedula_type   VARCHAR(2),
    p_cedula_number VARCHAR(15),
    p_phone         VARCHAR(25),
    p_role          VARCHAR(30),
    p_branch_id     UUID,
    p_status        VARCHAR(20) DEFAULT 'active',
    p_permissions   JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_staff_id UUID;
    v_catalog  JSONB := '{}'::jsonb;
    v_roles    JSONB := '{}'::jsonb;
    v_perm     TEXT;
    v_granted  JSONB;
BEGIN
    IF p_role IS NULL OR p_role NOT IN ('analyst','supervisor','collector','kyc_officer','admin') THEN
        RAISE EXCEPTION 'Rol desconocido: %', p_role USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(payload -> 'catalog', '{}'::jsonb),
           COALESCE(payload -> 'roles', '{}'::jsonb)
      INTO v_catalog, v_roles
      FROM public.ubii_lending_rules
     WHERE id = 'staff_permissions';

    -- Los permisos explicitos del alta SOLO pueden ser del catalogo.
    IF p_permissions IS NOT NULL THEN
        FOR v_perm IN SELECT jsonb_object_keys(p_permissions) LOOP
            IF NOT (v_catalog ? v_perm) THEN
                RAISE EXCEPTION 'Permiso desconocido: %', v_perm USING ERRCODE = '22023';
            END IF;
        END LOOP;
    END IF;

    INSERT INTO public.ubii_staff (
        auth_user_id, email, full_name, cedula_type, cedula_number,
        phone, role, branch_id, status, updated_at
    ) VALUES (
        p_auth_user_id, LOWER(p_email), p_full_name, p_cedula_type, p_cedula_number,
        p_phone, p_role, p_branch_id, p_status, NOW()
    )
    ON CONFLICT (email) DO UPDATE
        SET auth_user_id  = COALESCE(EXCLUDED.auth_user_id, public.ubii_staff.auth_user_id),
            full_name     = EXCLUDED.full_name,
            cedula_type   = EXCLUDED.cedula_type,
            cedula_number = EXCLUDED.cedula_number,
            phone         = EXCLUDED.phone,
            role          = EXCLUDED.role,
            branch_id     = EXCLUDED.branch_id,
            status        = EXCLUDED.status,
            updated_at    = NOW()
    RETURNING id INTO v_staff_id;

    -- Los permisos explicitos del alta se aplican como overrides 'grant'.
    -- El juego por rol se aplica solo (no como override), para que un
    -- cambio de rol future siga siendo automatico.
    IF p_permissions IS NOT NULL THEN
        v_granted := COALESCE(
            (SELECT jsonb_object_agg(key, value)
               FROM jsonb_each(p_permissions)
              WHERE value::text IN ('true','1','grant')), '{}'::jsonb);

        INSERT INTO public.ubii_staff_permission_overrides
            (staff_id, permission, effect, granted_by, note, updated_at)
        SELECT v_staff_id, jsonb_object_keys(v_granted), 'grant', NULL,
               'Permiso otorgado en el alta', NOW()
        ON CONFLICT (staff_id, permission) DO UPDATE
            SET effect     = 'grant',
                note       = 'Permiso otorgado en el alta',
                updated_at = NOW();
    END IF;

    PERFORM public.log_ubii_audit(
        'STAFF_MEMBER_UPSERT',
        'staff',
        NULL,
        NULL,
        'ubii_staff',
        v_staff_id,
        NULL,
        jsonb_build_object(
            'email', LOWER(p_email),
            'role', p_role,
            'status', p_status,
            'permissions', COALESCE(p_permissions, '{}'::jsonb)
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'staff_id', v_staff_id,
        'effective', public.get_ubii_staff_permissions(v_staff_id)
    );
END;
$function$;

-- ----------------------------------------------------------------------------
-- 8. RLS y permisos de las tablas nuevas
--
--    El navegador NUNCA lee ni escribe estas tablas: todo pasa por el
--    backend. Se cierran a anon/authenticated y se abre solo al service
--    role (y al backend, que entra como postgres).
-- ----------------------------------------------------------------------------

ALTER TABLE public.ubii_staff_permission_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ubii_staff_permission_overrides FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manages staff permission overrides"
    ON public.ubii_staff_permission_overrides;
CREATE POLICY "Service role manages staff permission overrides"
    ON public.ubii_staff_permission_overrides
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

REVOKE ALL ON TABLE public.ubii_staff_permission_overrides FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ubii_staff_permission_overrides TO service_role, postgres;

-- ----------------------------------------------------------------------------
-- 9. Permisos de ejecucion de las RPC (solo backend)
-- ----------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.get_ubii_staff_permissions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ubii_staff_permissions(UUID) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.set_ubii_staff_permission(UUID, VARCHAR, VARCHAR, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_ubii_staff_permission(UUID, VARCHAR, VARCHAR, UUID, TEXT) TO service_role, postgres;

REVOKE ALL ON FUNCTION public.list_ubii_staff_permissions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_ubii_staff_permissions() TO service_role, postgres;

REVOKE ALL ON FUNCTION public.upsert_ubii_staff_member(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, UUID, VARCHAR, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_ubii_staff_member(UUID, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, UUID, VARCHAR, JSONB) TO service_role, postgres;

COMMIT;
