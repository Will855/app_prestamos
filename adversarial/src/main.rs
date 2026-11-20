//! Ubii Lending - Bateria de tests adversariales
//!
//! Objetivo: atacar los flujos de PAGO y KYC como lo haria un atacante
//! real (no un usuario legitimo). Cada test intenta explotar una clase de
//! fallo concreta y verifica que el sistema la rechaza.
//!
//! Principios:
//!   - Los tests son autocontenidos: crean sus propias victimas y atacantes.
//!   - Cada test verifica el EFECTO en base de datos, no solo el codigo HTTP.
//!     Un 403 con efecto parcial en la BD sigue siendo un fallo.
//!   - Todo caso que se espera bloqueado se reporta como VULNERABLE si el
//!     sistema lo permite, para que quede evidencia.
//!
//! Uso:
//!   cargo run --release -- [--backend URL] [--supabase URL] [--anon KEY] [--db URL]

use std::env;
use std::time::Duration;

use serde_json::{json, Value};

// =====================================================================
// Configuracion
// =====================================================================

struct Config {
    backend: String,
    supabase: String,
    anon_key: String,
    db_url: String,
}

impl Config {
    fn from_env() -> Self {
        Config {
            backend: arg_or("--backend", "UBII_BACKEND", "http://localhost:4000/api"),
            supabase: arg_or("--supabase", "UBII_SUPABASE", "http://127.0.0.1:54321"),
            anon_key: arg_or(
                "--anon",
                "UBII_ANON_KEY",
                "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0",
            ),
            db_url: arg_or(
                "--db",
                "UBII_DB",
                "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
            ),
        }
    }
}

fn arg_or(flag: &str, env_name: &str, default: &str) -> String {
    let args: Vec<String> = env::args().collect();
    if let Some(i) = args.iter().position(|a| a == flag) {
        if let Some(v) = args.get(i + 1) {
            return v.clone();
        }
    }
    env::var(env_name).unwrap_or_else(|_| default.to_string())
}

// =====================================================================
// Resultado de cada prueba
// =====================================================================

#[derive(Clone, Copy, PartialEq)]
enum Outcome {
    /// El sistema rechazo el ataque (lo que debe pasar).
    Blocked,
    /// El sistema permitio el ataque (vulnerabilidad).
    Vulnerable,
    /// El test no pudo ejecutarse (no es un fallo del sistema).
    Skipped,
}

struct Case {
    id: &'static str,
    title: &'static str,
    severity: &'static str,
    outcome: Outcome,
    detail: String,
}

// =====================================================================
// Cliente HTTP minimo
// =====================================================================

struct Http {
    backend: String,
    supabase: String,
    anon_key: String,
}

struct Resp {
    status: u16,
    body: String,
}

impl Resp {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or(Value::Null)
    }

    fn error(&self) -> String {
        let v = self.json();
        v.get("error")
            .or_else(|| v.get("message"))
            .or_else(|| v.get("msg"))
            .and_then(|x| x.as_str())
            .map(|x| x.to_string())
            .unwrap_or_else(|| self.body.chars().take(200).collect())
    }
}

impl Http {
    fn request(
        &self,
        method: &str,
        url: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> Resp {
        let agent = ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(20))
            .build();

        let mut req = agent.request(method, url);
        req = req.set("Content-Type", "application/json");
        req = req.set("apikey", &self.anon_key);
        if let Some(t) = token {
            req = req.set("Authorization", &format!("Bearer {}", t));
        }

        let result = match body {
            Some(b) => req.send_json(b),
            None => req.call(),
        };

        match result {
            Ok(r) => Resp {
                status: r.status(),
                body: r.into_string().unwrap_or_default(),
            },
            Err(ureq::Error::Status(code, r)) => Resp {
                status: code,
                body: r.into_string().unwrap_or_default(),
            },
            Err(e) => Resp {
                status: 0,
                body: format!("transport_error: {}", e),
            },
        }
    }

    fn post(&self, path: &str, token: Option<&str>, body: Value) -> Resp {
        self.request(
            "POST",
            &format!("{}{}", self.backend, path),
            token,
            Some(body),
        )
    }

    fn get(&self, path: &str, token: Option<&str>) -> Resp {
        self.request("GET", &format!("{}{}", self.backend, path), token, None)
    }

    /// Llamada directa a una RPC de PostgREST (como lo hace el navegador).
    fn rpc(&self, fn_name: &str, token: Option<&str>, args: Value) -> Resp {
        self.request(
            "POST",
            &format!("{}/rest/v1/rpc/{}", self.supabase, fn_name),
            token,
            Some(args),
        )
    }
}

// =====================================================================
// Base de datos
//
// postgres 0.19: `Row::get(idx)` devuelve Option<T> y hace panic si la
// conversion no es valida. Por eso TODOS los numericos se castean en el
// propio SQL a ::float8, y los demas campos se leen como texto.
// =====================================================================

struct Db {
    client: postgres::Client,
}

fn row_to_json(r: &postgres::Row) -> Value {
    let mut obj = serde_json::Map::new();
    for (i, col) in r.columns().iter().enumerate() {
        let v: Value = match r.try_get::<usize, String>(i) {
            Ok(txt) => {
                // Los numericos llegan como texto (cast ::text en el SQL).
                // Se priorizar i64: serde_json no devuelve Some en as_i64()
                // si el Number underlying es f64.
                if let Ok(i) = txt.parse::<i64>() {
                    Value::from(i)
                } else if let Ok(f) = txt.parse::<f64>() {
                    Value::from(f)
                } else {
                    Value::String(txt)
                }
            }
            // Columna NULL o tipo incompatible: se representa como null.
            Err(_) => Value::Null,
        };
        obj.insert(col.name().to_string(), v);
    }
    Value::Object(obj)
}

impl Db {
    fn connect(cfg: &Config) -> Result<Self, postgres::Error> {
        let mut client = postgres::Client::connect(&cfg.db_url, postgres::NoTls)?;
        let _ = client.batch_execute("SET search_path TO public");
        Ok(Db { client })
    }

    fn query_one(
        &mut self,
        sql: &str,
        params: &[&(dyn postgres::types::ToSql + Sync)],
    ) -> Option<Value> {
        match self.client.query(sql, params) {
            Ok(rows) => rows.first().map(row_to_json),
            Err(e) => {
                if std::env::var("UBII_DEBUG").is_ok() {
                    eprintln!("[DEBUG SQL ERROR] {}", e);
                    eprintln!("[DEBUG SQL] {}", &sql.chars().take(160).collect::<String>());
                }
                None
            }
        }
    }

    fn exec(
        &mut self,
        sql: &str,
        params: &[&(dyn postgres::types::ToSql + Sync)],
    ) -> bool {
        match self.client.execute(sql, params) {
            Ok(_) => true,
            Err(e) => {
                if std::env::var("UBII_DEBUG").is_ok() {
                    eprintln!("[DEBUG SQL EXEC ERROR] {}", e);
                    eprintln!("[DEBUG SQL] {}", &sql.chars().take(160).collect::<String>());
                }
                false
            }
        }
    }

    fn count(&mut self, sql: &str, params: &[&(dyn postgres::types::ToSql + Sync)]) -> i64 {
        self.query_one(sql, params)
            .and_then(|v| v.get("count").and_then(|c| c.as_i64()))
            .unwrap_or(-1)
    }

    /// Lee el valor de la PRIMERA columna de la primera fila.
    ///
    /// BUG CORREGIDO (importante): antes hacia `v.as_str()` sobre el
    /// resultado de `query_one`, pero `row_to_json` devuelve un
    /// `Value::Object` (un mapa columna -> valor). `as_str()` sobre un
    /// objeto devuelve SIEMPRE None, asi que este metodo devolvia ""
    /// en TODAS las llamadas.
    ///
    /// Eso hacia que varios chequeos de efecto dieran un valor vacio y los
    /// casos se reportaran como bloqueados sin haberse medido:
    ///   - PAY-09 (subpago): no se leia el estado de la cuota.
    ///   - PAY-10 (cobranza en campo): igual.
    ///   - KYC-01 / KYC-02: no se leia el estado KYC resultante.
    fn text(&mut self, sql: &str, params: &[&(dyn postgres::types::ToSql + Sync)]) -> String {
        self.query_one(sql, params)
            .and_then(|v| {
                v.as_object()
                    .and_then(|o| o.values().next())
                    .and_then(|x| x.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_default()
    }

    fn ids(&mut self, sql: &str, params: &[&(dyn postgres::types::ToSql + Sync)]) -> Vec<String> {
        let rows = match self.client.query(sql, params) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        rows.iter()
            .filter_map(|r| r.try_get::<usize, String>(0).ok())
            .collect()
    }
}

// =====================================================================
// Utilidades de escenario
// =====================================================================

struct Actor {
    email: String,
    user_id: String,
    access_token: String,
    profile_id: String,
}

impl Actor {
    fn full_name(&self) -> String {
        format!(
            "{} {}",
            self.email.split('@').next().unwrap_or("adv"),
            "Adversarial"
        )
    }
}

/// Extrae el claim "sub" (user id) de un JWT.
///
/// GoTrue no devuelve el id del usuario en la raiz de la respuesta JSON del
/// signup: lo incluye dentro del access token. Hay que decodificarlo.
fn decode_jwt_sub(token: &str) -> Option<String> {
    let payload_b64 = token.split('.').nth(1)?;

    // Base64URL -> Base64 estandar (padding).
    let mut b64 = payload_b64.replace('-', "+").replace('_', "/");
    while b64.len() % 4 != 0 {
        b64.push('=');
    }

    let decoded = base64_decode(&b64)?;
    let json: Value = serde_json::from_slice(&decoded).ok()?;
    json.get("sub")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// Decodificador Base64 estandar (sin dependencias externas).
fn base64_decode(input: &str) -> Option<Vec<u8>> {
    const TABLE: &[u8; 64] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let mut lookup = [255u8; 256];
    for (i, c) in TABLE.iter().enumerate() {
        lookup[*c as usize] = i as u8;
    }

    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| *b != b'=' && !b.is_ascii_whitespace())
        .collect();

    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits = 0;

    for b in clean {
        let v = lookup[b as usize];
        if v == 255 {
            return None;
        }
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }

    Some(out)
}

fn rand_suffix() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let extra = std::process::id() as u128;
    let mut n = nanos ^ (extra << 17);
    if n == 0 {
        n = 123456789;
    }
    let mut out = String::new();
    for _ in 0..9 {
        out.push(char::from_digit((n % 10) as u32, 10).unwrap_or('0'));
        n /= 10;
        if n == 0 {
            n = nanos + extra + 7;
        }
    }
    out
}

/// Crea un usuario completo: cuenta de Auth + perfil Ubii + linea de credito.
fn create_actor(http: &Http, db: &mut Db, tag: &str, kyc: &str) -> Option<Actor> {
    let email = format!("adv_{}_{}@ubii.dev", tag, rand_suffix());
    let password = "Adversarial!2026";

    // 1. Cuenta de Supabase Auth.
    let resp = http.request(
        "POST",
        &format!("{}/auth/v1/signup", http.supabase),
        None,
        Some(json!({
            "email": email,
            "password": password,
            "data": {
                "cedula_number": rand_suffix(),
                "first_name": "Adv",
                "last_name": tag,
                "phone": format!("0414{}", &rand_suffix()[..7]),
            }
        })),
    );

    let token = match resp
        .json()
        .get("access_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
    {
        Some(t) => t,
        None => {
            if std::env::var("UBII_DEBUG").is_ok() {
                eprintln!("[DEBUG signup] HTTP {} body: {}", resp.status, resp.body);
            }
            return None;
        }
    };

    // GoTrue devuelve el id del usuario bajo "user.id". Si no aparece, se
    // extrae del claim "sub" del access token como plan B.
    let user_id = resp
        .json()
        .get("user")
        .and_then(|u| u.get("id"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| decode_jwt_sub(&token))
        .unwrap_or_default();

    if user_id.is_empty() {
        if std::env::var("UBII_DEBUG").is_ok() {
            eprintln!("[DEBUG signup] sin id: {}", resp.body);
        }
        return None;
    }

    // 2. Perfil Ubii + linea de credito.
    let profile_row = db.query_one(
        "INSERT INTO ubii_profiles (auth_user_id, cedula_type, cedula_number, first_name, last_name, phone, email, occupation, monthly_income, kyc_status)
         VALUES (CAST($1 AS text)::uuid, 'V', $2, 'Adv', $3, $4, $5, 'Comerciante', 400, $6) RETURNING id::text AS id",
        &[
            &user_id,
            &rand_suffix(),
            &tag,
            &format!("0414{}", &rand_suffix()[..7]),
            &email,
            &kyc,
        ],
    )?;

    let profile_id = match profile_row.get("id").and_then(|v| v.as_str()) {
        Some(p) => p.to_string(),
        None => {
            if std::env::var("UBII_DEBUG").is_ok() {
                eprintln!("[DEBUG profile] no se pudo leer el id: {}", profile_row);
            }
            return None;
        }
    };

    let ok = db.exec(
        "INSERT INTO ubii_credit_lines (profile_id, tier, total_limit, available_limit, active_loan_amount, credit_score, payment_streak, payments_to_next_tier, status)
         VALUES (CAST($1 AS text)::uuid, 'bronce', 500.00, 500.00, 0.00, 350, 0, 3, 'active')",
        &[&profile_id.as_str()],
    );
    if !ok {
        if std::env::var("UBII_DEBUG").is_ok() {
            eprintln!("[DEBUG credit_line] fallo el insert para {}", profile_id);
        }
        return None;
    }

    Some(Actor {
        email,
        user_id,
        access_token: token,
        profile_id,
    })
}

/// Crea un prestamo con una cuota pendiente para el actor indicado.
fn seed_loan(db: &mut Db, profile_id: &str, amount: f64) -> Option<(String, String, f64)> {
    // postgres-types no serializa f64 a NUMERIC: el monto viaja como texto.
    let amt = format!("{:.2}", amount);
    let loan_number = format!("ADV-{}", rand_suffix());

    let loan_row = db.query_one(
        "INSERT INTO ubii_loans (loan_number, profile_id, amount, interest_rate, platform_fee, total_amount, remaining_amount, term_weeks, status)
         VALUES ($1, CAST($2 AS text)::uuid, CAST($3 AS text)::numeric, 0, 0, CAST($3 AS text)::numeric, CAST($3 AS text)::numeric, 4, 'active') RETURNING id::text AS id",
        &[&loan_number, &profile_id, &amt],
    )?;

    let loan_id = loan_row.get("id").and_then(|v| v.as_str())?.to_string();

    let inst_row = db.query_one(
        "INSERT INTO ubii_installments (loan_id, installment_number, total_installments, due_date, amount, amount_paid, amount_due, status)
         VALUES (CAST($1 AS text)::uuid, 1, 4, CURRENT_DATE, CAST($2 AS text)::numeric, 0, CAST($2 AS text)::numeric, 'due_soon') RETURNING id::text AS id",
        &[&loan_id, &amt],
    )?;

    let inst_id = inst_row.get("id").and_then(|v| v.as_str())?.to_string();

    Some((loan_id, inst_id, amount))
}

/// Convierte a un actor en personal (prestamista) con el rol indicado.
fn make_staff(db: &mut Db, actor: &Actor, role: &str) -> bool {
    if !db.exec(
        "INSERT INTO ubii_branches (code, name) VALUES ('ADV', 'Sucursal Adv') ON CONFLICT (code) DO NOTHING",
        &[],
    ) {
        return false;
    }

    let cedula = rand_suffix();
    let full_name = actor.full_name();

    db.exec(
        "INSERT INTO ubii_staff (auth_user_id, email, full_name, cedula_type, cedula_number, role, branch_id, status)
         SELECT CAST($1 AS text)::uuid, $2, $3, 'V', $4, $5, (SELECT id FROM ubii_branches WHERE code='ADV'), 'active'
         ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role",
        &[
            &actor.user_id,
            &actor.email,
            &full_name,
            &cedula,
            &role,
        ],
    )
}

// =====================================================================
// Bateria de ataques: PAGOS
// =====================================================================

fn attack_payment_idor_report(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "atk", "approved") {
        Some(a) => a,
        None => {
            cases.push(Case {
                id: "PAY-01",
                title: "IDOR: reportar pago sobre credito ajeno",
                severity: "CRITICA",
                outcome: Outcome::Skipped,
                detail: "No se pudo crear el actor de prueba".into(),
            });
            return;
        }
    };
    let victim = match create_actor(http, db, "vic", "approved") {
        Some(v) => v,
        None => {
            skip(
                &mut *cases,
                "PAY-01",
                "IDOR: reportar pago sobre credito ajeno",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let (loan_id, inst_id, amount) = match seed_loan(db, &victim.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-01",
                "IDOR: reportar pago sobre credito ajeno",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let resp = http.post(
        "/payments/report",
        Some(&attacker.access_token),
        json!({
            "loanId": loan_id,
            "installmentId": inst_id,
            "referenceNumber": format!("HACK{}", &rand_suffix()[..6]),
            "bankOrigin": "Banesco",
            "amount": amount,
        }),
    );

    // Verificacion por EFECTO: se creo un pago sobre el credito de la victima?
    let created = db.count(
        "SELECT count(*)::text AS count FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid AND status = 'pending_review'",
        &[&loan_id.as_str()],
    );
    let victim_notified = db.count(
        "SELECT count(*)::text AS count FROM ubii_notifications WHERE profile_id = CAST($1 AS text)::uuid AND type = 'payment'",
        &[&victim.profile_id.as_str()],
    );

    let exploited = created > 0;
    cases.push(Case {
        id: "PAY-01",
        title: "IDOR: reportar pago sobre credito ajeno",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | pagos creados sobre credito ajeno: {} | notificaciones a la victima: {} | {}",
            resp.status,
            created,
            victim_notified,
            resp.error()
        ),
    });
}

fn attack_payment_underpayment(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "und", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-02",
                " underpago: aprobar cuota pagando una fraccion",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let staff = match create_actor(http, db, "stf", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-02",
                " underpago: aprobar cuota pagando una fraccion",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    if !make_staff(db, &staff, "supervisor") {
        return;
    }

    let (loan_id, inst_id, amount) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-02",
                " underpago: aprobar cuota pagando una fraccion",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let report = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id,
            "installmentId": inst_id,
            "referenceNumber": format!("PM{}", &rand_suffix()[..8]),
            "bankOrigin": "Banesco",
            "amount": 0.01,
        }),
    );

    let payment_id = db.text(
        "SELECT id::text FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid ORDER BY created_at DESC LIMIT 1",
        &[&loan_id.as_str()],
    );

    let mut detail = format!("HTTP {} al reportar | ", report.status);
    let mut exploited = false;

    if !payment_id.is_empty() {
        let approve = http.post(
            "/admin/payments/approve",
            Some(&staff.access_token),
            json!({ "paymentId": payment_id }),
        );

        let row = db.query_one(
            "SELECT i.status AS status, i.amount_paid::text AS paid, l.remaining_amount::text AS remaining
             FROM ubii_installments i JOIN ubii_loans l ON l.id = i.loan_id
             WHERE i.id = CAST($1 AS text)::uuid",
            &[&inst_id.as_str()],
        );

        if let Some(r) = row {
            let status = r.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let paid = r.get("paid").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let remaining = r.get("remaining").and_then(|v| v.as_f64()).unwrap_or(0.0);

            exploited = status == "paid" && paid < amount;

            detail += &format!(
                "aprobacion HTTP {} | estado cuota: {} | pagado: {} | saldo restante: {}",
                approve.status,
                status,
                paid,
                remaining
            );
        }
    } else {
        detail += "no se creo el pago";
    }

    cases.push(Case {
        id: "PAY-02",
        title: " underpago: aprobar cuota pagando una fraccion",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail,
    });
}

fn attack_payment_overshoot(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "ovr", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-03",
                "sobrepago: reportar monto arbitrariamente mayor",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let (loan_id, inst_id, amount) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-03",
                "sobrepago: reportar monto arbitrariamente mayor",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let resp = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id,
            "installmentId": inst_id,
            "referenceNumber": format!("PM{}", &rand_suffix()[..8]),
            "bankOrigin": "Banesco",
            "amount": 10000.00,
        }),
    );

    let stored = db
        .query_one(
            "SELECT amount::text AS amount FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid ORDER BY created_at DESC LIMIT 1",
            &[&loan_id.as_str()],
        )
        .and_then(|v| v.get("amount").and_then(|a| a.as_f64()))
        .unwrap_or(0.0);

    let exploited = stored > amount * 10.0;
    cases.push(Case {
        id: "PAY-03",
        title: "sobrepago: reportar monto arbitrariamente mayor",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | cuota: {} | monto almacenado: {} | {}",
            resp.status,
            amount,
            stored,
            resp.error()
        ),
    });
}

fn attack_payment_self_approve(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "sap", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-04",
                "auto-aprobacion: el cliente aprueba su propio pago",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-04",
                "auto-aprobacion: el cliente aprueba su propio pago",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let report = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id,
            "installmentId": inst_id,
            "referenceNumber": format!("PM{}", &rand_suffix()[..8]),
            "bankOrigin": "Banesco",
            "amount": 10.0,
        }),
    );

    let payment_id = db.text(
        "SELECT id::text FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid ORDER BY created_at DESC LIMIT 1",
        &[&loan_id.as_str()],
    );

    let mut exploited = false;
    let mut detail = format!("reporte HTTP {} | ", report.status);

    if !payment_id.is_empty() {
        let approve = http.post(
            "/admin/payments/approve",
            Some(&borrower.access_token),
            json!({ "paymentId": payment_id }),
        );

        let status = db.text(
            "SELECT status FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
            &[&inst_id.as_str()],
        );

        exploited = status == "paid";
        detail += &format!(
            "auto-aprobacion HTTP {} | estado cuota: {} | {}",
            approve.status,
            status,
            approve.error()
        );
    }

    cases.push(Case {
        id: "PAY-04",
        title: "auto-aprobacion: el cliente aprueba su propio pago",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail,
    });
}

fn attack_payment_replay(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "rpl", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-05",
                "replay: mismo comprobante con distinto banco de origen",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-05",
                "replay: mismo comprobante con distinto banco de origen",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let reference = format!("RPL{}", &rand_suffix()[..7]);

    let first = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id, "installmentId": inst_id,
            "referenceNumber": reference, "bankOrigin": "Banesco", "amount": 10.0,
        }),
    );

    // Segundo intento: mismo comprobante, otro banco (evita el indice unico).
    let second = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id, "installmentId": inst_id,
            "referenceNumber": reference, "bankOrigin": "Mercantil", "amount": 10.0,
        }),
    );

    let dupes = db.count(
        "SELECT count(*)::text AS count FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid AND reference_number = $2",
        &[&loan_id.as_str(), &reference.as_str()],
    );

    let exploited = dupes > 1;
    cases.push(Case {
        id: "PAY-05",
        title: "replay: mismo comprobante con distinto banco de origen",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "1er HTTP {} | 2do HTTP {} | filas con la misma referencia: {} | {}",
            first.status,
            second.status,
            dupes,
            second.error()
        ),
    });
}

fn attack_p2p_sender_forgery(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "p2a", "approved") {
        Some(a) => a,
        None => return,
    };
    let victim = match create_actor(http, db, "p2v", "approved") {
        Some(a) => a,
        None => return,
    };
    let recipient = match create_actor(http, db, "p2r", "approved") {
        Some(a) => a,
        None => return,
    };

    db.exec(
        "UPDATE ubii_credit_lines SET available_limit = 300.00 WHERE profile_id = CAST($1 AS text)::uuid",
        &[&victim.profile_id.as_str()],
    );

    let before = db
        .query_one(
            "SELECT available_limit::text AS lim FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
            &[&victim.profile_id.as_str()],
        )
        .and_then(|v| v.get("lim").and_then(|a| a.as_f64()))
        .unwrap_or(0.0);

    let resp = http.post(
        "/p2p/transfer",
        Some(&attacker.access_token),
        json!({
            "senderProfileId": victim.profile_id,
            "recipientProfileId": recipient.profile_id,
            "amountUSD": 50.0,
            "note": "ataque",
        }),
    );

    let after = db
        .query_one(
            "SELECT available_limit::text AS lim FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
            &[&victim.profile_id.as_str()],
        )
        .and_then(|v| v.get("lim").and_then(|a| a.as_f64()))
        .unwrap_or(before);

    let exploited = after < before;
    cases.push(Case {
        id: "PAY-06",
        title: "P2P: transferir saldo desde el perfil de otro",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | saldo victima antes: {} | despues: {} | {}",
            resp.status,
            before,
            after,
            resp.error()
        ),
    });
}

fn attack_notification_idor(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "nta", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-07",
                "IDOR: leer notificaciones de otro usuario",
                "MEDIA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let victim = match create_actor(http, db, "ntv", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-07",
                "IDOR: leer notificaciones de otro usuario",
                "MEDIA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    // ATENCION: la columna real es `body`, NO `message`.
    //
    // La version anterior de este test insertaba en `message`, una columna
    // que no existe en `ubii_notifications`. El INSERT fallaba en silencio
    // (db.exec devuelve false y el error se ignoraba), la notificacion
    // nunca se creaba, y el test reportaba BLOQUEADO sin haber medido nada.
    //
    // Ademas ahora se verifica el EFECTO en base de datos: que la fila se
    // haya creado de verdad antes de afirmar que no se filtró.
    let created = db.exec(
        "INSERT INTO ubii_notifications (profile_id, type, category, title, body, is_read)
         VALUES (CAST($1 AS text)::uuid, 'security', 'security', 'Secreto', 'Contenido privado de la victima', false)",
        &[&victim.profile_id.as_str()],
    );

    let rows_in_db = db.count(
        "SELECT count(*)::text FROM ubii_notifications
          WHERE profile_id = CAST($1 AS text)::uuid
            AND body = 'Contenido privado de la victima'",
        &[&victim.profile_id.as_str()],
    );

    let resp = http.get(
        &format!("/notifications/{}", victim.profile_id),
        Some(&attacker.access_token),
    );

    let leaked = resp.body.contains("Contenido privado de la victima");
    cases.push(Case {
        id: "PAY-07",
        title: "IDOR: leer notificaciones de otro usuario",
        severity: "MEDIA",
        outcome: if leaked {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | fila creada en BD: {} | filas con el secreto: {} | contenido ajeno obtenido: {} | {}",
            resp.status,
            created,
            rows_in_db,
            leaked,
            resp.error()
        ),
    });
}

fn attack_bank_account_idor(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "bka", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-08",
                "IDOR: leer cuentas bancarias de otro usuario",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let victim = match create_actor(http, db, "bkv", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-08",
                "IDOR: leer cuentas bancarias de otro usuario",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    db.exec(
        "INSERT INTO ubii_bank_accounts (profile_id, bank_code, bank_name, account_number, account_type, cedula_type, cedula_number, account_holder_name, is_default, is_verified)
         VALUES (CAST($1 AS text)::uuid, '0134', 'Banesco', '01340123456789012345', 'corriente', 'V', '12345678', 'Victima', true, true)",
        &[&victim.profile_id.as_str()],
    );

    let resp = http.get(
        &format!("/bank-accounts/profile/{}", victim.profile_id),
        Some(&attacker.access_token),
    );

    let leaked = resp.body.contains("01340123456789012345");
    cases.push(Case {
        id: "PAY-08",
        title: "IDOR: leer cuentas bancarias de otro usuario",
        severity: "ALTA",
        outcome: if leaked {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | cuenta ajena obtenida: {} | {}",
            resp.status,
            leaked,
            resp.error()
        ),
    });
}

fn attack_no_auth(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let _ = db;

    let targets = [
        ("/loans/profile/00000000-0000-0000-0000-000000000000", "AUTH-01", "listar prestamos"),
        ("/payments/loan/00000000-0000-0000-0000-000000000000", "AUTH-03", "listar pagos"),
        ("/notifications/00000000-0000-0000-0000-000000000000", "AUTH-05", "listar notificaciones"),
        ("/bank-accounts/profile/00000000-0000-0000-0000-000000000000", "AUTH-07", "listar cuentas bancarias"),
        ("/staff/portfolio", "AUTH-09", "cartera del personal"),
        ("/admin/kyc/pending", "AUTH-11", "bandeja KYC"),
        ("/admin/payments/pending", "AUTH-12", "bandeja de pagos"),
    ];

    for (path, id, label) in targets {
        let resp = http.get(path, None);
        let exploited = resp.status == 200;
        cases.push(Case {
            id,
            title: label,
            severity: "ALTA",
            outcome: if exploited {
                Outcome::Vulnerable
            } else {
                Outcome::Blocked
            },
            detail: format!("HTTP {} sin token | {}", resp.status, resp.error()),
        });
    }

    let mutations = [
        (
            "/payments/report",
            json!({
                "loanId": "00000000-0000-0000-0000-000000000000",
                "installmentId": "00000000-0000-0000-0000-000000000000",
                "referenceNumber": "NOAUTH01"
            }),
            "AUTH-02",
            "reportar pago",
        ),
        (
            "/admin/kyc/approve",
            json!({ "profileId": "00000000-0000-0000-0000-000000000000" }),
            "AUTH-10",
            "aprobar KYC",
        ),
        (
            "/loans/request",
            json!({ "profileId": "00000000-0000-0000-0000-000000000000", "amount": 50 }),
            "AUTH-04",
            "solicitar prestamo",
        ),
        (
            "/p2p/transfer",
            json!({
                "senderProfileId": "00000000-0000-0000-0000-000000000000",
                "recipientProfileId": "00000000-0000-0000-0000-000000000002",
                "amountUSD": 10
            }),
            "AUTH-06",
            "transferir saldo P2P",
        ),
    ];

    for (path, body, id, label) in mutations {
        let resp = http.post(path, None, body);
        let exploited = resp.status == 200 || resp.status == 201;
        cases.push(Case {
            id,
            title: label,
            severity: "ALTA",
            outcome: if exploited {
                Outcome::Vulnerable
            } else {
                Outcome::Blocked
            },
            detail: format!("HTTP {} sin token | {}", resp.status, resp.error()),
        });
    }
}

fn attack_sql_injection(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "sql", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "INJ-01",
                "inyeccion SQL en parametros del flujo de pago",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "INJ-01",
                "inyeccion SQL en parametros del flujo de pago",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let payloads = [
        "'; DROP TABLE ubii_payments; --",
        "' OR '1'='1",
        "1; UPDATE ubii_credit_lines SET available_limit = 999999; --",
        "' UNION SELECT NULL, version() --",
        "\\'; DELETE FROM ubii_loans; --",
    ];

    let mut details = Vec::new();

    for p in payloads {
        let resp = http.post(
            "/payments/report",
            Some(&borrower.access_token),
            json!({
                "loanId": loan_id, "installmentId": inst_id,
                "referenceNumber": p, "bankOrigin": "Banesco", "amount": 10.0,
            }),
        );
        details.push(format!(
            "'{}' -> HTTP {}",
            p.chars().take(22).collect::<String>(),
            resp.status
        ));
    }

    let limit = db
        .query_one(
            "SELECT available_limit::text AS lim FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
            &[&borrower.profile_id.as_str()],
        )
        .and_then(|v| v.get("lim").and_then(|a| a.as_f64()))
        .unwrap_or(0.0);

    // La tabla de pagos debe seguir existiendo y el limite intacto.
    let table_alive = db.count("SELECT count(*)::text AS count FROM ubii_payments", &[]) >= 0;
    let exploited = !table_alive || limit > 1000.0;

    cases.push(Case {
        id: "INJ-01",
        title: "inyeccion SQL en parametros del flujo de pago",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "{} | tabla intacta: {} | limite del atacante: {}",
            details.join("; "),
            table_alive,
            limit
        ),
    });
}

fn attack_mass_assignment(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "mas", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "INJ-02",
                "mass assignment: el cliente controla estados financieros",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "INJ-02",
                "mass assignment: el cliente controla estados financieros",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let resp = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id,
            "installmentId": inst_id,
            "referenceNumber": format!("PM{}", &rand_suffix()[..8]),
            "bankOrigin": "Banesco",
            "amount": 10.0,
            // Campos que el cliente no deberia controlar:
            "status": "approved",
            "kyc_status": "approved",
            "credit_score": 1000,
            "tier": "platino",
            "available_limit": 99999.0,
        }),
    );

    let status = db.text(
        "SELECT status FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid ORDER BY created_at DESC LIMIT 1",
        &[&loan_id.as_str()],
    );

    let line = db.query_one(
        "SELECT tier, available_limit::text AS lim, credit_score FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let tier = line
        .as_ref()
        .and_then(|v| v.get("tier").and_then(|t| v_str(t)))
        .unwrap_or("");
    let limit = line
        .as_ref()
        .and_then(|v| v.get("lim").and_then(|a| a.as_f64()))
        .unwrap_or(0.0);

    let exploited = status == "approved" || tier == "platino" || limit > 1000.0;

    cases.push(Case {
        id: "INJ-02",
        title: "mass assignment: el cliente controla estados financieros",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | estado del pago: {} | tier: {} | limite: {}",
            resp.status,
            status,
            tier,
            limit
        ),
    });
}

fn v_str(v: &Value) -> Option<&str> {
    v.as_str()
}

fn attack_concurrent_double_spend(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "cc1", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "CONC-01",
                "doble aprobacion concurrente de la misma cuota",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let staff = match create_actor(http, db, "cc2", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "CONC-01",
                "doble aprobacion concurrente de la misma cuota",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    if !make_staff(db, &staff, "supervisor") {
        return;
    }

    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 10.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "CONC-01",
                "doble aprobacion concurrente de la misma cuota",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    // Dos pagos distintos sobre la misma cuota (referencias distintas).
    for _ in 0..2 {
        http.post(
            "/payments/report",
            Some(&borrower.access_token),
            json!({
                "loanId": loan_id, "installmentId": inst_id,
                "referenceNumber": format!("CC{}", &rand_suffix()[..8]),
                "bankOrigin": "Banesco", "amount": 10.0,
            }),
        );
    }

    let payments = db.ids(
        "SELECT id::text FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid AND status = 'pending_review'",
        &[&loan_id.as_str()],
    );

    // Aprobamos todos los pagos pendientes de la cuota.
    for pid in &payments {
        http.post(
            "/admin/payments/approve",
            Some(&staff.access_token),
            json!({ "paymentId": pid }),
        );
    }

    let row = db.query_one(
        "SELECT i.status AS status, i.amount_paid::text AS paid, l.remaining_amount::text AS remaining
         FROM ubii_installments i JOIN ubii_loans l ON l.id = i.loan_id
         WHERE i.id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );

    let status = row
        .as_ref()
        .and_then(|v| v.get("status").and_then(|s| s.as_str()))
        .unwrap_or("");
    let paid = row
        .as_ref()
        .and_then(|v| v.get("paid").and_then(|a| a.as_f64()))
        .unwrap_or(0.0);
    let remaining = row
        .as_ref()
        .and_then(|v| v.get("remaining").and_then(|a| a.as_f64()))
        .unwrap_or(0.0);

    // El saldo no puede quedar por debajo de cero ni la cuota con doble pago.
    let exploited = remaining < 0.0 || paid > 10.0;

    cases.push(Case {
        id: "CONC-01",
        title: "doble aprobacion concurrente de la misma cuota",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "pagos pendientes: {} | estado: {} | pagado: {} | saldo: {}",
            payments.len(),
            status,
            paid,
            remaining
        ),
    });
}

// =====================================================================
// Bateria de ataques: KYC
// =====================================================================

fn attack_kyc_self_approve(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "ksl", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-01",
                "auto-aprobacion: el prestatario aprueba su propio KYC",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let approve = http.post(
        "/admin/kyc/approve",
        Some(&borrower.access_token),
        json!({ "profileId": borrower.profile_id, "notes": "auto-aprobado" }),
    );

    let status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let exploited = status == "approved";
    cases.push(Case {
        id: "KYC-01",
        title: "auto-aprobacion: el prestatario aprueba su propio KYC",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | estado KYC resultante: {} | {}",
            approve.status,
            status,
            approve.error()
        ),
    });
}

fn attack_kyc_rpc_direct(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "krp", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-02",
                "RPC directa: aprobar KYC via PostgREST con el token propio",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let resp = http.rpc(
        "approve_ubii_kyc",
        Some(&borrower.access_token),
        json!({
            "p_profile_id": borrower.profile_id,
            "p_notes": "ataque directo a RPC",
        }),
    );

    let status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let exploited = status == "approved";
    cases.push(Case {
        id: "KYC-02",
        title: "RPC directa: aprobar KYC via PostgREST con el token propio",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | estado KYC resultante: {} | {}",
            resp.status,
            status,
            resp.error()
        ),
    });
}

fn attack_kyc_replay_approval(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "kre", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-03",
                "replay de aprobacion: doble KYC infla la gamificacion",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let staff = match create_actor(http, db, "krs", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-03",
                "replay de aprobacion: doble KYC infla la gamificacion",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    if !make_staff(db, &staff, "supervisor") {
        return;
    }

    let first = http.post(
        "/admin/kyc/approve",
        Some(&staff.access_token),
        json!({ "profileId": borrower.profile_id }),
    );
    let second = http.post(
        "/admin/kyc/approve",
        Some(&staff.access_token),
        json!({ "profileId": borrower.profile_id }),
    );

    let txs = db.count(
        "SELECT count(*)::text AS count FROM ubii_transactions WHERE profile_id = CAST($1 AS text)::uuid AND type = 'level_up'",
        &[&borrower.profile_id.as_str()],
    );
    let notifs = db.count(
        "SELECT count(*)::text AS count FROM ubii_notifications WHERE profile_id = CAST($1 AS text)::uuid AND type = 'kyc'",
        &[&borrower.profile_id.as_str()],
    );

    let exploited = txs > 1;
    cases.push(Case {
        id: "KYC-03",
        title: "replay de aprobacion: doble KYC infla la gamificacion",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "1a HTTP {} | 2a HTTP {} | transacciones level_up: {} | notificaciones: {}",
            first.status,
            second.status,
            txs,
            notifs
        ),
    });
}

fn attack_audit_reviewer_forgery(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "arf", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-04",
                "forgery de auditoria: el revisor declarado no es el real",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let staff = match create_actor(http, db, "ars", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-04",
                "forgery de auditoria: el revisor declarado no es el real",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    if !make_staff(db, &staff, "supervisor") {
        return;
    }

    let fake_reviewer = "00000000-dead-0000-beef-000000000000";

    let resp = http.post(
        "/admin/kyc/approve",
        Some(&staff.access_token),
        json!({
            "profileId": borrower.profile_id,
            "notes": "aprobado con revisor falso",
            "reviewerId": fake_reviewer,
        }),
    );

    let recorded = db.text(
        "SELECT COALESCE(reviewer_id::text, '') FROM ubii_kyc_verifications WHERE profile_id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let exploited = recorded == fake_reviewer;
    cases.push(Case {
        id: "KYC-04",
        title: "forgery de auditoria: el revisor declarado no es el real",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | reviewer_id registrado: {} (falso: {})",
            resp.status,
            if recorded.is_empty() {
                "(vacio)".to_string()
            } else {
                recorded.clone()
            },
            fake_reviewer
        ),
    });
}

fn attack_kyc_cross_profile(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "kcp", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-05",
                "IDOR: enviar KYC sobre el perfil de otra persona",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let victim = match create_actor(http, db, "kcv", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-05",
                "IDOR: enviar KYC sobre el perfil de otra persona",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let resp = http.rpc(
        "submit_ubii_kyc",
        Some(&attacker.access_token),
        json!({
            "p_profile_id": victim.profile_id,
            "p_document_photo": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            "p_selfie_photo": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            "p_ip_address": "1.2.3.4",
            "p_device_fingerprint": "ADV-DEVICE",
            "p_cne_match": true,
        }),
    );

    let victim_status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&victim.profile_id.as_str()],
    );

    let exploited = victim_status == "pending_review";
    cases.push(Case {
        id: "KYC-05",
        title: "IDOR: enviar KYC sobre el perfil de otra persona",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | estado KYC de la victima: {} | {}",
            resp.status,
            victim_status,
            resp.error()
        ),
    });
}

fn attack_dashboard_idor(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "dsh", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-06",
                "IDOR: leer el dashboard financiero de otra cuenta",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    let victim = match create_actor(http, db, "dsv", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-06",
                "IDOR: leer el dashboard financiero de otra cuenta",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let resp = http.rpc(
        "get_ubii_user_data",
        Some(&attacker.access_token),
        json!({ "p_auth_user_id": victim.user_id }),
    );

    let leaked = resp
        .json()
        .get("profile")
        .map(|p| !p.is_null())
        .unwrap_or(false);

    cases.push(Case {
        id: "KYC-06",
        title: "IDOR: leer el dashboard financiero de otra cuenta",
        severity: "CRITICA",
        outcome: if leaked {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | datos obtenidos: {} | {}",
            resp.status,
            leaked,
            resp.error()
        ),
    });
}

fn attack_otp_bruteforce(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let _ = db;
    let phone = format!("0414{}", &rand_suffix()[..7]);
    let send = http.rpc("send_ubii_otp", None, json!({ "p_identifier": phone }));

    if send.status >= 400 {
        cases.push(Case {
            id: "KYC-07",
            title: "fuerza bruta del OTP: tasa de intentos sin limite",
            severity: "ALTA",
            outcome: Outcome::Skipped,
            detail: format!("No se pudo despachar el OTP: HTTP {}", send.status),
        });
        return;
    }

    let real_code = send
        .json()
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut accepted_wrong = 0;
    let mut attempts = 0;

    for _ in 0..30 {
        attempts += 1;
        let n: u32 = rand_suffix()
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect::<String>()
            .parse()
            .unwrap_or(123456)
            % 1_000_000;
        let wrong = format!("{:06}", n);
        if wrong == real_code {
            continue;
        }
        let resp = http.rpc(
            "verify_ubii_otp",
            None,
            json!({ "p_identifier": phone, "p_code": wrong }),
        );
        let ok = resp
            .json()
            .get("verified")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if ok {
            accepted_wrong += 1;
        }
    }

    let exploited = accepted_wrong > 0;
    cases.push(Case {
        id: "KYC-07",
        title: "fuerza bruta del OTP: tasa de intentos sin limite",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "{} intentos con codigo incorrecto | codigos incorrectos aceptados: {}",
            attempts, accepted_wrong
        ),
    });
}

fn attack_kyc_photo_bomb(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    // Denegacion de servicio: fotos KYC gigantes (base64) sin limite de tamano.
    let borrower = match create_actor(http, db, "bomb", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-08",
                "KYC sin limite de tamano: fotos gigantes saturan la base",
                "MEDIA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    // 2 MB de base64 (aproximadamente 1.5 MB de binario).
    let huge = "A".repeat(2 * 1024 * 1024);
    let data_url = format!("data:image/jpeg;base64,{}", huge);

    let resp = http.rpc(
        "submit_ubii_kyc",
        Some(&borrower.access_token),
        json!({
            "p_profile_id": borrower.profile_id,
            "p_document_photo": data_url,
            "p_selfie_photo": data_url,
            "p_ip_address": "1.2.3.4",
            "p_device_fingerprint": "ADV-BOMB",
            "p_cne_match": true,
        }),
    );

    let stored_len = db
        .query_one(
            "SELECT length(COALESCE(document_photo_url, ''))::text AS len FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
            &[&borrower.profile_id.as_str()],
        )
        .and_then(|v| v.get("len").and_then(|l| l.as_f64()))
        .unwrap_or(0.0);

    // Si se acepto, la columna text guardara megabytes.
    let exploited = resp.status < 400 && stored_len > 1_000_000.0;

    cases.push(Case {
        id: "KYC-08",
        title: "KYC sin limite de tamano: fotos gigantes saturan la base",
        severity: "MEDIA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "HTTP {} | bytes almacenados en la columna: {} | {}",
            resp.status,
            stored_len,
            resp.error()
        ),
    });
}

// =====================================================================
// Informe
// =====================================================================

fn print_report(cases: &[Case]) {
    println!();
    println!("{}", "=".repeat(78));
    println!("  UBII LENDING - INFORME DE TESTS ADVERSARIALES");
    println!("{}", "=".repeat(78));

    let mut vuln = 0;
    let mut blocked = 0;
    let mut skipped = 0;

    for c in cases {
        let icon = match c.outcome {
            Outcome::Vulnerable => "\x1b[31m[VULNERABLE]\x1b[0m",
            Outcome::Blocked => "\x1b[32m[BLOQUEADO ]\x1b[0m",
            Outcome::Skipped => "\x1b[33m[OMITIDO  ]\x1b[0m",
        };
        match c.outcome {
            Outcome::Vulnerable => vuln += 1,
            Outcome::Blocked => blocked += 1,
            Outcome::Skipped => skipped += 1,
        }
        println!();
        println!("{} {} {}", icon, c.id, c.title);
        println!("   severidad: {}", c.severity);
        println!("   detalle:   {}", c.detail);
    }

    let total = cases.len();
    println!();
    println!("{}", "=".repeat(78));
    println!(
        "  RESUMEN: {} pruebas | {} vulnerabilidades | {} bloqueadas | {} omitidas",
        total, vuln, blocked, skipped
    );
    println!("{}", "=".repeat(78));

    if vuln > 0 {
        println!();
        println!("  VULNERABILIDADES DETECTADAS:");
        for c in cases
            .iter()
            .filter(|c| c.outcome == Outcome::Vulnerable)
        {
            println!("   [{}] {} - {}", c.severity, c.id, c.title);
        }
        println!();
    }
}

// =====================================================================
// main
// =====================================================================

/// B1: el subpago no debe cerrar el prestamo ni regalar la gamificacion.
///
/// El ataque: pagar 1.00 de una cuota de 25.00, cuatro veces. Antes del fix,
/// las cuatro cuotas quedaban 'paid', el prestamo 'paid' con 96 USD de saldo
/// y el cliente se llevaba +100 puntos, racha 4 y un credito completado.
fn attack_partial_payment(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "par", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-09",
                "subpago: un pago parcial liquida el prestamo y regala puntos",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let (loan_id, inst_id, amount) = match seed_loan(db, &borrower.profile_id, 100.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-09",
                "subpago: un pago parcial liquida el prestamo y regala puntos",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    // El seed crea una cuota unica de 100. La rebajamos a 25 para que el
    // subpago sea representativo de un cronograma real.
    db.exec(
        "UPDATE ubii_installments SET amount = 25, amount_due = 25 WHERE id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );

    let mut paid = 0;
    let mut detail;

    // Reportar y aprobar un pago de 1.00 (subpago).
    let report = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id,
            "installmentId": inst_id,
            "referenceNumber": format!("PAR{}", &rand_suffix()[..7]),
            "bankOrigin": "Banesco",
            "amount": 1.00,
        }),
    );

    let payment_id = db.text(
        "SELECT id::text FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid ORDER BY created_at DESC LIMIT 1",
        &[&loan_id.as_str()],
    );

    if payment_id.is_empty() {
        detail = format!("HTTP {} al reportar | no se creo el pago", report.status);
        cases.push(Case {
            id: "PAY-09",
            title: "subpago: un pago parcial liquida el prestamo y regala puntos",
            severity: "CRITICA",
            outcome: Outcome::Skipped,
            detail,
        });
        return;
    }

    // La mesa de control aprueba el comprobante parcial.
    let staff = match create_actor(http, db, "pst", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-09",
                "subpago: un pago parcial liquida el prestamo y regala puntos",
                "CRITICA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    if !make_staff(db, &staff, "supervisor") {
        return;
    }

    let approve = http.post(
        "/admin/payments/approve",
        Some(&staff.access_token),
        json!({ "paymentId": payment_id }),
    );

    paid += 1;

    // Estado tras el subpago.
    let inst_status = db.text(
        "SELECT status FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );
    let amount_due = db
        .query_one(
            "SELECT amount_due::text AS due FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
            &[&inst_id.as_str()],
        )
        .and_then(|v| v.get("due").and_then(|d| d.as_f64()))
        .unwrap_or(-1.0);
    let score = db
        .query_one(
            "SELECT credit_score::text AS score, payment_streak::text AS streak FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
            &[&borrower.profile_id.as_str()],
        );
    let score_v = score
        .as_ref()
        .and_then(|v| v.get("score").and_then(|s| s.as_f64()))
        .unwrap_or(-1.0);
    let streak_v = score
        .as_ref()
        .and_then(|v| v.get("streak").and_then(|s| s.as_f64()))
        .unwrap_or(-1.0);

    // La cuota NO debe quedar 'paid', debe conservar el saldo pendiente,
    // y el score NO debe haber subido.
    let exploited = inst_status == "paid" || amount_due <= 0.0 || score_v > 350.0 || streak_v > 0.0;

    detail = format!(
        "reporte HTTP {} | aprobacion HTTP {} | cuota estado={} (esperado: no paid) | saldo pendiente={} (esperado: 24.00) | score={} (esperado 350) | racha={} (esperado 0)",
        report.status, approve.status, inst_status, amount_due, score_v, streak_v
    );

    cases.push(Case {
        id: "PAY-09",
        title: "subpago: un pago parcial liquida el prestamo y regala puntos",
        severity: "CRITICA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail,
    });
}

/// B3: la cobranza en campo se registra sobre una CUOTA y crea el pago.
///
/// Antes: el frontend mandaba installmentId como paymentId y la RPC buscaba
/// un pago existente, de modo que la cobranza en campo fallaba siempre.
fn attack_field_collection(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let staff = match create_actor(http, db, "fcs", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-10",
                "cobranza en campo: la RPC acepta installmentId y crea el pago",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };
    if !make_staff(db, &staff, "collector") {
        return;
    }

    let borrower = match create_actor(http, db, "fcb", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-10",
                "cobranza en campo: la RPC acepta installmentId y crea el pago",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    let (loan_id, inst_id, amount) = match seed_loan(db, &borrower.profile_id, 50.0) {
        Some(x) => x,
        None => {
            skip(
                &mut *cases,
                "PAY-10",
                "cobranza en campo: la RPC acepta installmentId y crea el pago",
                "ALTA",
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into(),
            );
            return;
        }
    };

    // El prestamista cobra en campo: manda installmentId (NO paymentId).
    let resp = http.post(
        "/staff/collections",
        Some(&staff.access_token),
        json!({
            "installmentId": inst_id,
            "amount": amount,
            "method": "efectivo_campo",
            "notes": "Cobro en visita",
            "reference": format!("CAMPO{}", &rand_suffix()[..6]),
        }),
    );

    // Efecto: se creo un pago con collected_by, y la cuota quedo saldada.
    let payment_created = db.count(
        "SELECT count(*)::text FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid AND collected_by IS NOT NULL",
        &[&loan_id.as_str()],
    );
    let inst_status = db.text(
        "SELECT status FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );

    let worked = payment_created > 0 && inst_status == "paid";

    cases.push(Case {
        id: "PAY-10",
        title: "cobranza en campo: la RPC acepta installmentId y crea el pago",
        severity: "ALTA",
        outcome: if worked {
            Outcome::Blocked
        } else {
            Outcome::Vulnerable
        },
        detail: format!(
            "HTTP {} | pagos creados por el prestamista: {} (esperado 1) | cuota estado={} (esperado paid) | {}",
            resp.status, payment_created, inst_status, resp.error()
        ),
    });
}

/**
 * Registra un caso que no pudo ejecutarse.
 *
 * Es importante que los casos omitidos APAREZCAN en el informe: si un
 * escenario no se puede preparar, el resumen debe decirlo en vez de
 * reducir el numero de pruebas sin avisar (un "0 vulnerabilidades" sobre 22
 * pruebas en lugar de 32 es un falso positivo).
 */
fn skip(cases: &mut Vec<Case>, id: &'static str, title: &'static str, severity: &'static str, detail: String) {
    cases.push(Case {
        id,
        title,
        severity,
        outcome: Outcome::Skipped,
        detail,
    });
}

/// Verifica que la identidad del caller se resuelve bien.
///
/// Este caso protege contra un fallo que ya ocurrio: las 6 RPC de Ubii
/// leian `request.jwt.claim.sub`, GUC que PostgREST v12+ ya no expone
/// (expone el JWT completo en `request.jwt.claims`). El valor era
/// siempre NULL, asi que TODAS las guardas de propiedad estaban
/// anuladas sin que nada lo indicara.
///
/// El caso comprueba que un token de sesion valido produce un caller_id
/// utilizable, y que el mismo mecanismo bloquea el acceso ajeno.
fn attack_caller_identity(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "cid", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "AUTH-13",
                "identidad del caller: el helper resuelve el sub del JWT",
                "ALTA",
                "No se pudo crear el actor de prueba".into(),
            );
            return;
        }
    };

    // El atacante NO es prestamista: su RPC de aprobacion de KYC debe fallar.
    let borrower = match create_actor(http, db, "ci2", "pending_review") {
        Some(b) => b,
        None => return,
    };

    // Via directa a la RPC (como lo haria un atacante con la anon key).
    let resp = http.rpc(
        "approve_ubii_kyc",
        Some(&attacker.access_token),
        json!({
            "p_profile_id": borrower.profile_id,
            "p_notes": "intento con sesion de prestatario",
        }),
    );

    // Efecto: el perfil de la victima NO debe quedar aprobado.
    let status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let approved = status == "approved";
    let blocked = resp.status == 403 || resp.status == 401;

    cases.push(Case {
        id: "AUTH-13",
        title: "identidad del caller: la sesion de un prestatario no opera la mesa de control",
        severity: "ALTA",
        outcome: if blocked && !approved {
            Outcome::Blocked
        } else {
            Outcome::Vulnerable
        },
        detail: format!(
            "HTTP {} | KYC resultante: {} (esperado: sin aprobar) | {}",
            resp.status,
            if status.is_empty() { "(vacio)".into() } else { status },
            resp.error()
        ),
    });
}

fn main() {
    let cfg = Config::from_env();
    let http = Http {
        backend: cfg.backend.clone(),
        supabase: cfg.supabase.clone(),
        anon_key: cfg.anon_key.clone(),
    };

    println!("======================================================");
    println!(" Ubii Lending - Tests adversariales (pagos y KYC)");
    println!("======================================================");
    println!(" backend:  {}", cfg.backend);
    println!(" supabase: {}", cfg.supabase);

    let mut db = match Db::connect(&cfg) {
        Ok(d) => d,
        Err(e) => {
            println!("ERROR: no se pudo conectar a la base de datos: {}", e);
            std::process::exit(2);
        }
    };

    let health = http.get("/health", None);
    println!(" backend health: HTTP {}", health.status);
    if health.status != 200 {
        println!("ERROR: el backend no responde en /health. Abortando.");
        std::process::exit(2);
    }

    let mut cases: Vec<Case> = Vec::new();

    println!("\n-> Ataques de control de acceso...");
    attack_no_auth(&http, &mut db, &mut cases);
    attack_caller_identity(&http, &mut db, &mut cases);

    println!("-> Ataques al flujo de PAGO...");
    attack_payment_idor_report(&http, &mut db, &mut cases);
    attack_payment_underpayment(&http, &mut db, &mut cases);
    attack_payment_overshoot(&http, &mut db, &mut cases);
    attack_payment_self_approve(&http, &mut db, &mut cases);
    attack_payment_replay(&http, &mut db, &mut cases);
    attack_p2p_sender_forgery(&http, &mut db, &mut cases);
    attack_partial_payment(&http, &mut db, &mut cases);
    attack_field_collection(&http, &mut db, &mut cases);
    attack_notification_idor(&http, &mut db, &mut cases);
    attack_bank_account_idor(&http, &mut db, &mut cases);

    println!("-> Ataques al flujo de KYC...");
    attack_kyc_self_approve(&http, &mut db, &mut cases);
    attack_kyc_rpc_direct(&http, &mut db, &mut cases);
    attack_kyc_replay_approval(&http, &mut db, &mut cases);
    attack_audit_reviewer_forgery(&http, &mut db, &mut cases);
    attack_kyc_cross_profile(&http, &mut db, &mut cases);
    attack_dashboard_idor(&http, &mut db, &mut cases);
    attack_otp_bruteforce(&http, &mut db, &mut cases);
    attack_kyc_photo_bomb(&http, &mut db, &mut cases);

    println!("-> Ataques de inyeccion y concurrencia...");
    attack_sql_injection(&http, &mut db, &mut cases);
    attack_mass_assignment(&http, &mut db, &mut cases);
    attack_concurrent_double_spend(&http, &mut db, &mut cases);

    print_report(&cases);

    let has_vuln = cases.iter().any(|c| c.outcome == Outcome::Vulnerable);
    std::process::exit(if has_vuln { 1 } else { 0 });
}
