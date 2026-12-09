#!/usr/bin/env node
/**
 * =============================================================================
 * UBII LENDING - SEED DE USUARIOS DE DEMOSTRACION (sandbox)
 * =============================================================================
 * Crea usuarios de prueba en la base de datos del sandbox:
 *
 *   - Sin argumentos: los DOS usuarios de demo de siempre (una prestataria y
 *     una persona de personal).
 *   - Con argumentos: UN usuario adicional del tipo indicado.
 *
 * Uso:
 *   # Los dos usuarios de demo (datos y contrasenas generados al azar)
 *   node deploy/seed-demo-users.mjs
 *
 *   # Un usuario extra
 *   node deploy/seed-demo-users.mjs --rol staff --nombre "Ana Prueba" \
 *        --email ana.prueba@ubii.local --cedula V-80000001 [--rol-app analyst]
 *   node deploy/seed-demo-users.mjs --rol prestataria --nombre "Luis Prueba" \
 *        --email luis.prueba@ubii.local --cedula V-80000002 [--telefono 04120001234]
 *
 * Opciones:
 *   --rol <staff|prestataria>  Tipo de usuario (por defecto: los dos de demo)
 *   --rol-app <rol>            Rol dentro de la app para el personal:
 *                              analyst|supervisor|collector|kyc_officer|admin
 *                              (por defecto: analyst, el de menos permisos
 *                              dentro de los operativos; NUNCA admin salvo
 *                              que se pida explicitamente)
 *   --nombre <"Nombre Apellido">
 *   --email <correo>
 *   --cedula <V-12345678 | 12345678>
 *   --telefono <04120001234>
 *   --password <clave>         NO recomendado: por defecto se genera al azar
 *
 * Reglas de seguridad (obligatorias):
 *   - Las contrasenas se GENERAN AL AZAR en el momento de ejecutar el script.
 *     Nunca hay una constante en el repo ni en ningun fichero versionado.
 *   - Los datos que no se pasan por linea de comandos tambien son aleatorios
 *     y genericos: no se escribe ningun nombre, cedula ni telefono real de
 *     ninguna persona.
 *   - El script NO guarda las credenciales en ningun sitio: las escribe en
 *     la salida estandar (stdout) como JSON y las resume en stderr.
 *     Quien lo ejecuta decide donde guardarlas (en la VM, fichero modo 600).
 *   - Es idempotente: si el correo ya existe, no se duplica la cuenta ni se
 *     cambia su contrasena; se informa de que ya existia.
 *   - Permisos minimos: la prestataria es una cuenta normal y el personal
 *     usa el rol indicado (por defecto 'analyst', nunca '*' de admin).
 *
 * Donde se ejecuta: dentro del contenedor `backend` del stack de sandbox
 * (ahi estan disponibles Node, el cliente `pg` y las variables de entorno
 * SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / DATABASE_URL).
 *
 *   docker compose cp deploy/seed-demo-users.mjs backend:/app/seed-demo-users.mjs
 *   docker compose exec -T backend node /app/seed-demo-users.mjs > ~/demo-users.json
 * =============================================================================
 */
import crypto from 'crypto';
import pg from 'pg';

const { Client } = pg;

// ---------------------------------------------------------------------------
// Configuracion
// ---------------------------------------------------------------------------
const GOTRUE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const DATABASE_URL = process.env.DATABASE_URL || '';

const APP_ROLES = ['analyst', 'supervisor', 'collector', 'kyc_officer', 'admin'];

// El log va a stderr para que stdout contenga SOLO el JSON de credenciales.
const log = (...args) => console.error('[seed]', ...args);

// ---------------------------------------------------------------------------
// Linea de comandos
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = {
    kind: null,
    appRole: null,
    name: null,
    email: null,
    cedula: null,
    phone: null,
    password: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) {
        console.error(`[seed] Falta el valor de ${arg}`);
        process.exit(2);
      }
      return v;
    };
    switch (arg) {
      case '--rol':
      case '--tipo':
        out.kind = next().toLowerCase();
        break;
      case '--rol-app':
      case '--rol-app-role':
        out.appRole = next().toLowerCase();
        break;
      case '--nombre':
        out.name = next();
        break;
      case '--email':
        out.email = next();
        break;
      case '--cedula':
        out.cedula = next();
        break;
      case '--telefono':
      case '--phone':
        out.phone = next();
        break;
      case '--password':
        out.password = next();
        break;
      case '--help':
      case '-h':
        console.error(
          'Uso: seed-demo-users.mjs [--rol staff|prestataria] [--rol-app <rol>] ' +
            '[--nombre "Nombre Apellido"] [--email correo] [--cedula V-12345678] ' +
            '[--telefono 04120001234]'
        );
        process.exit(0);
        break;
      default:
        console.error(`[seed] Opcion desconocida: ${arg}`);
        process.exit(2);
    }
  }
  if (out.kind && !['staff', 'personal', 'prestataria', 'prestatario', 'cliente'].includes(out.kind)) {
    console.error(`[seed] --rol debe ser 'staff' o 'prestataria' (valor: ${out.kind})`);
    process.exit(2);
  }
  if (out.kind) {
    out.kind = ['staff', 'personal'].includes(out.kind) ? 'staff' : 'prestataria';
  }
  if (out.appRole && !APP_ROLES.includes(out.appRole)) {
    console.error(`[seed] --rol-app debe ser uno de: ${APP_ROLES.join(', ')}`);
    process.exit(2);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

if (!GOTRUE_URL || !SERVICE_ROLE_KEY || !DATABASE_URL) {
  console.error(
    '[seed] Faltan SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY o DATABASE_URL. ' +
      'Ejecutar dentro del contenedor backend del stack de sandbox.'
  );
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Generadores de datos ficticios
// ---------------------------------------------------------------------------

/** Contrasena aleatoria: 18 caracteres de clases variadas, sin comillas. */
function randomPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '-_.!@#';
  const all = upper + lower + digits + symbols;

  const pick = (set) => set[crypto.randomInt(set.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < 18) chars.push(pick(all));

  // Barajar (Fisher-Yates) para que la posicion de los simbolos sea casual.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** Cedula ficticia: 8 digitos que empiezan por 8 (formato venezolano). */
function randomCedula() {
  let n = '8';
  for (let i = 0; i < 7; i++) n += String(crypto.randomInt(10));
  return n;
}

/**
 * Telefono ficticio con formato movil venezolano (0412 000 xxxx).
 * El bloque "000" lo hace reconocible como de pruebas y reduce (casi a cero)
 * la posibilidad de coincidir con una linea real.
 */
function randomPhone() {
  let n = '0412000';
  for (let i = 0; i < 4; i++) n += String(crypto.randomInt(10));
  return n;
}

/** Sufijo aleatorio para los correos: evita colisiones al reejecutar. */
function randomSuffix() {
  return crypto.randomBytes(4).toString('hex');
}

/** Normaliza "V-12345678" / "12345678" -> {type, number}. */
function parseCedula(raw) {
  const text = String(raw || '').trim();
  const digits = text.replace(/\D/g, '');
  const type = /^[VEve]/i.test(text) ? text.charAt(0).toUpperCase() : 'V';
  return { type, number: digits };
}

/** Normaliza un telefono: solo digitos, con 0 delante si viene sin prefijo. */
function parsePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10 && /^(412|414|424|416|426)/.test(digits)) return `0${digits}`;
  if (digits.length === 12 && digits.startsWith('58')) return `0${digits.slice(2)}`;
  return digits;
}

// ---------------------------------------------------------------------------
// GoTrue (Admin API)
// ---------------------------------------------------------------------------
async function createAuthUser(email, password, userMetadata) {
  const res = await fetch(`${GOTRUE_URL}/admin/users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      apikey: SERVICE_ROLE_KEY,
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: userMetadata,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.id) {
    const msg = String(payload?.msg || payload?.message || payload?.error_description || res.status);
    throw new Error(`GoTrue no pudo crear el usuario ${email}: ${msg}`);
  }
  return String(payload.id);
}

/**
 * Busca el usuario en auth.users por correo. Se consulta la base de datos y
 * no la Admin API de GoTrue: es exacto y no depende de la paginacion.
 */
async function findAuthUserByEmail(client, email) {
  const res = await client.query(
    `SELECT id FROM auth.users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [email]
  );
  return res.rows[0]?.id ? String(res.rows[0].id) : null;
}

async function deleteAuthUser(id) {
  try {
    await fetch(`${GOTRUE_URL}/admin/users/${id}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
        apikey: SERVICE_ROLE_KEY,
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    log('AVISO: no se pudo borrar el usuario de autenticacion', id, err?.message || err);
  }
}

// ---------------------------------------------------------------------------
// Postgres
// ---------------------------------------------------------------------------

/**
 * Alta de la prestataria por el MISMO camino que la aplicacion:
 * OTP telefonico verificado + public.register_ubii_user (perfil + linea
 * de credito con las reglas de negocio).
 */
async function createBorrower(client, target) {
  const otp = await client.query(`SELECT public.send_ubii_otp($1) AS result`, [target.phone]);
  const otpCode = String(otp.rows[0]?.result?.code || '');
  if (!otpCode) {
    throw new Error(`send_ubii_otp no devolvio codigo: ${JSON.stringify(otp.rows[0]?.result)}`);
  }
  const otpCheck = await client.query(`SELECT public.verify_ubii_otp($1, $2) AS result`, [
    target.phone,
    otpCode,
  ]);
  if (otpCheck.rows[0]?.result?.verified !== true) {
    throw new Error(`verify_ubii_otp fallo: ${JSON.stringify(otpCheck.rows[0]?.result)}`);
  }

  const reg = await client.query(
    `SELECT public.register_ubii_user(
        $1::uuid, $2::varchar, $3::varchar, $4::varchar, $5::varchar,
        $6::varchar, $7::varchar, $8::varchar, $9::numeric, $10::date,
        $11::varchar, $12::varchar, $13::boolean
     ) AS result`,
    [
      target.authUserId,
      target.cedulaType,
      target.cedulaNumber,
      target.firstName,
      target.lastName,
      target.phone,
      target.email,
      target.occupation,
      250.0,
      null,
      'seed-demo-users',
      null,
      true,
    ]
  );
  const regResult = reg.rows[0]?.result;
  if (!regResult || regResult.success === false) {
    throw new Error(`register_ubii_user fallo: ${JSON.stringify(regResult)}`);
  }
  return regResult?.profile?.id || null;
}

/** Alta del personal: fila en public.ubii_staff (rol por defecto: analyst). */
async function createStaff(client, target) {
  const fullName = `${target.firstName} ${target.lastName}`.trim();
  await client.query('BEGIN');
  try {
    const branch = await client.query(
      `INSERT INTO public.ubii_branches (code, name, region)
            VALUES ('PRIN', 'Principal', 'Demo')
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`
    );
    const branchId = branch.rows[0]?.id;

    const staffRow = await client.query(
      `INSERT INTO public.ubii_staff
            (auth_user_id, email, full_name, cedula_type, cedula_number,
             phone, role, branch_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
       RETURNING id`,
      [
        target.authUserId,
        target.email,
        fullName,
        target.cedulaType,
        target.cedulaNumber,
        target.phone,
        target.appRole,
        branchId,
      ]
    );
    await client.query('COMMIT');
    return staffRow.rows[0]?.id || null;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Programa principal
// ---------------------------------------------------------------------------
function buildTargets() {
  const suffix = randomSuffix();

  if (args.kind) {
    // ---- Un usuario pedido por linea de comandos -------------------------
    const isStaff = args.kind === 'staff';
    const nameParts = String(args.name || '').trim().split(/\s+/).filter(Boolean);
    const cedula = parseCedula(args.cedula || randomCedula());
    return [
      {
        kind: isStaff ? 'staff' : 'prestataria',
        appRole: isStaff ? args.appRole || 'analyst' : null,
        email: String(args.email || `demo.${isStaff ? 'personal' : 'prestataria'}.${suffix}@example.com`)
          .trim()
          .toLowerCase(),
        firstName: nameParts[0] || (isStaff ? 'Demo' : 'Demo'),
        lastName: nameParts.length > 1 ? nameParts.slice(1).join(' ') : isStaff ? 'Personal' : 'Prestataria',
        cedulaType: cedula.type,
        cedulaNumber: cedula.number,
        phone: parsePhone(args.phone || randomPhone()),
        password: args.password || randomPassword(),
        explicit: true,
      },
    ];
  }

  // ---- Los dos usuarios de demo de siempre ------------------------------
  return [
    {
      kind: 'prestataria',
      appRole: null,
      email: `demo.prestataria.${suffix}@example.com`,
      firstName: 'Demo',
      lastName: 'Prestataria',
      cedulaType: 'V',
      cedulaNumber: randomCedula(),
      phone: randomPhone(),
      password: randomPassword(),
      explicit: false,
    },
    {
      kind: 'staff',
      appRole: args.appRole || 'analyst',
      email: `demo.personal.${suffix}@example.com`,
      firstName: 'Demo',
      lastName: 'Personal',
      cedulaType: 'V',
      cedulaNumber: randomCedula(),
      phone: randomPhone(),
      password: randomPassword(),
      explicit: false,
    },
  ];
}

async function main() {
  const targets = buildTargets();
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();

  const createdAuthIds = [];
  const results = [];

  try {
    for (const target of targets) {
      const fullName = `${target.firstName} ${target.lastName}`.trim();

      // ---- Idempotencia: si ya existe, no se toca nada -------------------
      const existingAuthId = await findAuthUserByEmail(client, target.email);
      if (existingAuthId) {
        const existingDb = await client.query(
          `SELECT
              (SELECT id FROM public.ubii_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1) AS profile_id,
              (SELECT id FROM public.ubii_staff   WHERE LOWER(email) = LOWER($1) LIMIT 1) AS staff_id`,
          [target.email]
        );
        log(
          `YA EXISTIA  ${target.kind.padEnd(11)} ${target.email} ` +
            '(no se duplica ni se cambia la contrasena)'
        );
        results.push({
          kind: target.kind,
          rol_app: target.appRole,
          estado: 'ya_existia',
          email: target.email,
          identificador: target.email,
          cedula: `${target.cedulaType}-${target.cedulaNumber}`,
          telefono: target.phone,
          nombre: fullName,
          password: null,
          profile_id: existingDb.rows[0]?.profile_id || null,
          staff_id: existingDb.rows[0]?.staff_id || null,
        });
        continue;
      }

      // ---- Alta ----------------------------------------------------------
      const authUserId = await createAuthUser(target.email, target.password, {
        full_name: fullName,
        cedula: `${target.cedulaType}-${target.cedulaNumber}`,
        phone: target.phone,
      });
      createdAuthIds.push(authUserId);
      target.authUserId = authUserId;

      let profileId = null;
      let staffId = null;
      if (target.kind === 'staff') {
        staffId = await createStaff(client, target);
      } else {
        profileId = await createBorrower(client, target);
      }

      log(
        `CREADO      ${target.kind.padEnd(11)} ${target.email}  ` +
          `contrasena: ${target.password}`
      );
      results.push({
        kind: target.kind,
        rol_app: target.appRole,
        estado: 'creado',
        email: target.email,
        identificador:
          target.kind === 'staff'
            ? target.email
            : `${target.cedulaType}-${target.cedulaNumber}`,
        cedula: `${target.cedulaType}-${target.cedulaNumber}`,
        telefono: target.phone,
        nombre: fullName,
        password: target.password,
        profile_id: profileId,
        staff_id: staffId,
      });
    }

    // ---- Salida: SOLO JSON por stdout ------------------------------------
    const payload = {
      generado_en: new Date().toISOString(),
      aviso: 'Credenciales de DEMOSTRACION generadas al azar. No son datos reales.',
      usuarios: results,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);

    // ---- Resumen legible por consola -------------------------------------
    console.error('');
    console.error('=== USUARIOS DE DEMOSTRACION (guardar en un fichero modo 600) ===');
    for (const r of results) {
      if (r.estado === 'creado') {
        console.error(`  [${r.kind}] ${r.email}`);
        console.error(`      rol:       ${r.rol_app || 'prestataria (usuario normal)'}`);
        console.error(`      contrasena: ${r.password}`);
        console.error(`      entrar con: ${r.identificador}`);
      } else {
        console.error(`  [${r.kind}] ${r.email}  -- YA EXISTIA (sin cambios)`);
      }
    }
    console.error('');
  } catch (err) {
    log('ERROR:', err?.message || err);
    // Se deshace lo creado: ni usuarios huerfanos en Auth ni filas a medias.
    for (const id of createdAuthIds) await deleteAuthUser(id);
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error('[seed] ERROR fatal:', err?.message || err);
  process.exit(1);
});
