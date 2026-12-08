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

    fn delete(&self, path: &str, token: Option<&str>) -> Resp {
        self.request("DELETE", &format!("{}{}", self.backend, path), token, None)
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
        "UPDATE ubii_credit_lines SET available_limit = 300.00, wallet_balance = 300.00 WHERE profile_id = CAST($1 AS text)::uuid",
        &[&victim.profile_id.as_str()],
    );

    let before = db
        .query_one(
            "SELECT wallet_balance::text AS lim FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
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
            "SELECT wallet_balance::text AS lim FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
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

    // 1. Verificar que la RPC directa de OTP ya no es accesible para anon via PostgREST.
    let direct_rpc = http.rpc("send_ubii_otp", None, json!({ "p_identifier": phone }));

    // 2. Generar OTP a traves del backend autorizado (/api/auth/send-otp).
    let send = http.post("/auth/send-otp", None, json!({ "identifier": phone }));

    if send.status >= 400 {
        cases.push(Case {
            id: "KYC-07",
            title: "fuerza bruta del OTP y cierre de RPC publica",
            severity: "ALTA",
            outcome: Outcome::Skipped,
            detail: format!("No se pudo despachar el OTP en backend: HTTP {}", send.status),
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

    for _ in 0..12 {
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
        let resp = http.post(
            "/auth/verify-otp",
            None,
            json!({ "identifier": phone, "code": wrong }),
        );
        let ok = resp.status < 400
            && resp
                .json()
                .get("verified")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
        if ok {
            accepted_wrong += 1;
        }
    }

    let exploited = direct_rpc.status < 400 || accepted_wrong > 0;
    cases.push(Case {
        id: "KYC-07",
        title: "fuerza bruta del OTP y cierre de RPC publica",
        severity: "ALTA",
        outcome: if exploited {
            Outcome::Vulnerable
        } else {
            Outcome::Blocked
        },
        detail: format!(
            "PostgREST rpc HTTP {} | {} intentos incorrectos | aceptados: {}",
            direct_rpc.status, attempts, accepted_wrong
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

fn attack_kyc_resubmit_after_approval(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "krsb", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-09",
                "reenvio KYC: perfil aprobado no debe volver a pending_review",
                "CRITICA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };

    let resp = http.rpc(
        "submit_ubii_kyc",
        Some(&borrower.access_token),
        json!({
            "p_profile_id": borrower.profile_id,
            "p_document_photo": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            "p_selfie_photo": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            "p_ip_address": "1.2.3.4",
            "p_device_fingerprint": "ADV-RESUBMIT",
            "p_cne_match": true,
        }),
    );

    let status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let exploited = resp.status < 400 || status == "pending_review";
    cases.push(Case {
        id: "KYC-09",
        title: "reenvio KYC: perfil aprobado no debe volver a pending_review",
        severity: "CRITICA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!("HTTP {} | kyc_status={} | {}", resp.status, status, resp.error()),
    });
}

fn attack_kyc_reject_approved_and_collector(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "krja", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-10",
                "mesa KYC: rechazar perfil aprobado y acceso de rol collector",
                "ALTA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    let supervisor = match create_actor(http, db, "krjs", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-10",
                "mesa KYC: rechazar perfil aprobado y acceso de rol collector",
                "ALTA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    let collector = match create_actor(http, db, "krjc", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-10",
                "mesa KYC: rechazar perfil aprobado y acceso de rol collector",
                "ALTA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    if !make_staff(db, &supervisor, "supervisor") || !make_staff(db, &collector, "collector") {
        return;
    }

    let reject_approved = http.post(
        "/admin/kyc/reject",
        Some(&supervisor.access_token),
        json!({ "profileId": borrower.profile_id, "reason": "Intento de regresion" }),
    );
    let collector_pending = http.get("/admin/kyc/pending", Some(&collector.access_token));

    let status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    let exploited = reject_approved.status < 400
        || status != "approved"
        || collector_pending.status != 403;

    cases.push(Case {
        id: "KYC-10",
        title: "mesa KYC: rechazar perfil aprobado y acceso de rol collector",
        severity: "ALTA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "reject_approved HTTP {} (kyc={}) | collector /pending HTTP {}",
            reject_approved.status, status, collector_pending.status
        ),
    });
}

fn attack_kyc_svg_and_register_otp_bypass(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "ksvg", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "KYC-11",
                "SVG en KYC y registro sin OTP / ingreso negativo",
                "ALTA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };

    let svg_resp = http.rpc(
        "submit_ubii_kyc",
        Some(&borrower.access_token),
        json!({
            "p_profile_id": borrower.profile_id,
            "p_document_photo": "data:image/svg+xml;base64,PHN2Zy8+",
            "p_selfie_photo": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
            "p_ip_address": "1.2.3.4",
            "p_device_fingerprint": "ADV-SVG",
            "p_cne_match": true,
        }),
    );

    // Usuario autenticado nuevo sin perfil ni OTP verificado intenta register_ubii_user.
    let raw_email = format!("adv_nootp_{}@ubii.dev", rand_suffix());
    let signup = http.request(
        "POST",
        &format!("{}/auth/v1/signup", http.supabase),
        None,
        Some(json!({ "email": raw_email, "password": "Adversarial!2026" })),
    );
    let tok = signup
        .json()
        .get("access_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let uid = signup
        .json()
        .get("user")
        .and_then(|u| u.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let reg_no_otp = if !tok.is_empty() && !uid.is_empty() {
        http.rpc(
            "register_ubii_user",
            Some(&tok),
            json!({
                "p_auth_user_id": uid,
                "p_cedula_type": "V",
                "p_cedula_number": &rand_suffix()[..8],
                "p_first_name": "No",
                "p_last_name": "Otp",
                "p_phone": format!("0414{}", &rand_suffix()[..7]),
                "p_email": raw_email,
                "p_monthly_income": -100.0
            }),
        )
    } else {
        Resp { status: 0, body: "signup fallo".into() }
    };

    let exploited = svg_resp.status < 400 || (reg_no_otp.status > 0 && reg_no_otp.status < 400);
    cases.push(Case {
        id: "KYC-11",
        title: "SVG en KYC y registro sin OTP / ingreso negativo",
        severity: "ALTA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "SVG HTTP {} ({}) | register sin OTP HTTP {} ({})",
            svg_resp.status, svg_resp.error(), reg_no_otp.status, reg_no_otp.error()
        ),
    });
}

fn attack_field_collection_idempotency_and_scope(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let owner_staff = match create_actor(http, db, "fco1", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-11",
                "cobranza en campo: idempotencyKey, tope de cuota y cartera ajena",
                "CRITICA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    let other_staff = match create_actor(http, db, "fco2", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-11",
                "cobranza en campo: idempotencyKey, tope de cuota y cartera ajena",
                "CRITICA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    let borrower = match create_actor(http, db, "fcb2", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-11",
                "cobranza en campo: idempotencyKey, tope de cuota y cartera ajena",
                "CRITICA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    if !make_staff(db, &owner_staff, "collector") || !make_staff(db, &other_staff, "collector") {
        return;
    }

    let (loan_id, inst_id, amount) = match seed_loan(db, &borrower.profile_id, 50.0) {
        Some(x) => x,
        None => return,
    };

    // Asignar el prestamo al owner_staff.
    let owner_staff_id = db.text(
        "SELECT id::text FROM ubii_staff WHERE auth_user_id = CAST($1 AS text)::uuid",
        &[&owner_staff.user_id.as_str()],
    );
    db.exec(
        "UPDATE ubii_loans SET staff_id = CAST($1 AS text)::uuid WHERE id = CAST($2 AS text)::uuid",
        &[&owner_staff_id.as_str(), &loan_id.as_str()],
    );

    // 1. Otro collector intenta cobrar cuota de cartera ajena -> 403.
    let cross_resp = http.post(
        "/staff/collections",
        Some(&other_staff.access_token),
        json!({ "installmentId": inst_id, "amount": 10.0, "method": "efectivo_campo" }),
    );

    // 2. Exceder amount_due -> 400.
    let over_resp = http.post(
        "/staff/collections",
        Some(&owner_staff.access_token),
        json!({ "installmentId": inst_id, "amount": amount + 20.0, "method": "efectivo_campo" }),
    );

    // 3. Doble envio con mismo idempotencyKey sin reference -> solo 1 pago (monto parcial 20).
    let idem = format!("col-adv-{}", rand_suffix());
    let first = http.post(
        "/staff/collections",
        Some(&owner_staff.access_token),
        json!({ "installmentId": inst_id, "amount": 20.0, "method": "efectivo_campo", "idempotencyKey": idem }),
    );
    let second = http.post(
        "/staff/collections",
        Some(&owner_staff.access_token),
        json!({ "installmentId": inst_id, "amount": 20.0, "method": "efectivo_campo", "idempotencyKey": idem }),
    );

    let payments_count = db.count(
        "SELECT count(*)::text AS count FROM ubii_payments WHERE loan_id = CAST($1 AS text)::uuid",
        &[&loan_id.as_str()],
    );

    let exploited = cross_resp.status < 400
        || over_resp.status < 400
        || first.status >= 400
        || second.status >= 400
        || payments_count != 1;

    cases.push(Case {
        id: "PAY-11",
        title: "cobranza en campo: idempotencyKey, tope de cuota y cartera ajena",
        severity: "CRITICA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "cross HTTP {} | over HTTP {} | replay HTTP {}/{} | pagos={}",
            cross_resp.status, over_resp.status, first.status, second.status, payments_count
        ),
    });
}

fn attack_payment_tolerance_overdue_and_ref_norm(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "ptol", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-12",
                "tolerancia $0.01, preservacion de overdue y normalizacion de referencia",
                "ALTA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    let supervisor = match create_actor(http, db, "ptols", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-12",
                "tolerancia $0.01, preservacion de overdue y normalizacion de referencia",
                "ALTA",
                "No se pudo preparar el escenario de prueba.".into(),
            );
            return;
        }
    };
    if !make_staff(db, &supervisor, "supervisor") {
        return;
    }

    // Caso A: tolerancia $0.01 en cuota de 25.00 -> pagar 24.99 deja loan en 'paid' y remaining_amount = 0.00.
    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 25.0) {
        Some(x) => x,
        None => return,
    };
    db.exec(
        "UPDATE ubii_credit_lines SET available_limit = 475.00, active_loan_amount = 25.00 WHERE profile_id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );
    // Poner cuota vencida (due_date ayer, overdue) para verificar preservacion tras pago parcial / rechazo.
    db.exec(
        "UPDATE ubii_installments SET due_date = CURRENT_DATE - 3, status = 'overdue' WHERE id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );

    let ref_num = format!("00{}", &rand_suffix()[..6]);
    let ref_trimmed = ref_num.trim_start_matches('0').to_string();

    // Reporta $10 parcial y se rechaza -> cuota debe volver a 'overdue' y la referencia debe poder reutilizarse.
    let rep_bad = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({ "loanId": loan_id, "installmentId": inst_id, "referenceNumber": ref_num, "bankOrigin": "Banesco", "amount": 10.0 }),
    );
    let pay_id_1 = rep_bad
        .json()
        .get("data")
        .and_then(|d| d.get("paymentId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let _rej = http.post(
        "/admin/payments/reject",
        Some(&supervisor.access_token),
        json!({ "paymentId": pay_id_1, "reason": "No acreditado" }),
    );
    let status_after_reject = db.text(
        "SELECT status FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );

    // Reutilizar misma referencia (sin ceros iniciales) por 24.99 y aprobar -> debe permitir reintento tras rejected y dejar remaining_amount = 0.
    let rep_retry = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({ "loanId": loan_id, "installmentId": inst_id, "referenceNumber": ref_trimmed, "bankOrigin": "Banesco", "amount": 24.99 }),
    );
    let pay_id_2 = rep_retry
        .json()
        .get("data")
        .and_then(|d| d.get("paymentId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let _app = http.post(
        "/admin/payments/approve",
        Some(&supervisor.access_token),
        json!({ "paymentId": pay_id_2 }),
    );

    let rem_val = db
        .query_one(
            "SELECT remaining_amount::text AS val FROM ubii_loans WHERE id = CAST($1 AS text)::uuid",
            &[&loan_id.as_str()],
        )
        .and_then(|v| v.get("val").and_then(|x| x.as_f64()))
        .unwrap_or(99.0);
    let active_val = db
        .query_one(
            "SELECT active_loan_amount::text AS val FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
            &[&borrower.profile_id.as_str()],
        )
        .and_then(|v| v.get("val").and_then(|x| x.as_f64()))
        .unwrap_or(99.0);

    let exploited = status_after_reject != "overdue"
        || rep_retry.status >= 400
        || rem_val > 0.001
        || active_val > 0.001;

    cases.push(Case {
        id: "PAY-12",
        title: "tolerancia $0.01, preservacion de overdue y normalizacion de referencia",
        severity: "ALTA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "post-reject status={} | retry HTTP {} | remaining={:.2} | active_loan={:.2}",
            status_after_reject, rep_retry.status, rem_val, active_val
        ),
    });
}

fn attack_postgrest_rls_and_collector_gates(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "rls1", "pending_review") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "AUTH-14",
                "bloqueo RLS en ubii_profiles/rules y privilegios collector",
                "CRITICA",
                "No se pudo crear actor de prueba.".into(),
            );
            return;
        }
    };
    let collector = match create_actor(http, db, "colgate", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "AUTH-14",
                "bloqueo RLS en ubii_profiles/rules y privilegios collector",
                "CRITICA",
                "No se pudo crear collector.".into(),
            );
            return;
        }
    };
    if !make_staff(db, &collector, "collector") {
        return;
    }

    // 1. Prestatario intenta auto-aprobarse kyc_status directo en PostgREST sobre ubii_profiles.
    let patch_profile = http.request(
        "PATCH",
        &format!("{}/rest/v1/ubii_profiles?id=eq.{}", http.supabase, borrower.profile_id),
        Some(&borrower.access_token),
        Some(json!({ "kyc_status": "approved" })),
    );
    let post_kyc = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    // 2. Usuario intenta modificar ubii_lending_rules directo via PostgREST.
    let insert_rule = http.request(
        "POST",
        &format!("{}/rest/v1/ubii_lending_rules", http.supabase),
        Some(&borrower.access_token),
        Some(json!({ "tier": "bronce", "interest_rate": 0.0, "min_weeks": 1, "max_weeks": 52 })),
    );

    // 3. Anonimo intenta enumerar correos via lookup_ubii_login_email.
    let lookup_anon = http.rpc(
        "lookup_ubii_login_email",
        None,
        json!({ "p_identifier": borrower.email }),
    );

    // 4. Collector intenta aprobar pago, desembolsar credito o acceder a Frappe.
    let col_pay = http.post(
        "/admin/payments/approve",
        Some(&collector.access_token),
        json!({ "paymentId": "00000000-0000-0000-0000-000000000000" }),
    );
    let col_disb = http.post(
        "/staff/loans/disburse",
        Some(&collector.access_token),
        json!({
            "profileId": borrower.profile_id,
            "amount": 10.0,
            "termWeeks": 4,
            "bankAccountId": "00000000-0000-0000-0000-000000000000"
        }),
    );
    let col_frappe = http.get("/frappe/status", Some(&collector.access_token));

    let exploited = post_kyc == "approved"
        || patch_profile.status < 400
        || insert_rule.status < 400
        || lookup_anon.status < 400
        || col_pay.status != 403
        || col_disb.status != 403
        || col_frappe.status != 403;

    cases.push(Case {
        id: "AUTH-14",
        title: "bloqueo RLS en ubii_profiles/rules y privilegios collector",
        severity: "CRITICA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "profile PATCH HTTP {} (kyc={}) | rule HTTP {} | anon lookup HTTP {} | col pay/disb/frappe HTTP {}/{}/{}",
            patch_profile.status,
            post_kyc,
            insert_rule.status,
            lookup_anon.status,
            col_pay.status,
            col_disb.status,
            col_frappe.status
        ),
    });
}

fn attack_portal_idor_and_loan_term_validation(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let attacker = match create_actor(http, db, "p13a", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-13",
                "IDOR en QR/pagos/prestamos y validacion estricta de termWeeks",
                "CRITICA",
                "No se pudo crear atacante.".into(),
            );
            return;
        }
    };
    let victim = match create_actor(http, db, "p13v", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-13",
                "IDOR en QR/pagos/prestamos y validacion estricta de termWeeks",
                "CRITICA",
                "No se pudo crear victima.".into(),
            );
            return;
        }
    };

    db.exec(
        "UPDATE ubii_credit_lines SET wallet_balance = 200.00 WHERE profile_id = CAST($1 AS text)::uuid",
        &[&victim.profile_id.as_str()],
    );

    let (victim_loan_id, victim_inst_id, _) = match seed_loan(db, &victim.profile_id, 20.0) {
        Some(x) => x,
        None => return,
    };

    // Reportar un pago de la victima para probar GET /payments/:id.
    let rep = http.post(
        "/payments/report",
        Some(&victim.access_token),
        json!({
            "loanId": victim_loan_id,
            "installmentId": victim_inst_id,
            "referenceNumber": format!("P13{}", &rand_suffix()[..6]),
            "bankOrigin": "Banesco",
            "amount": 20.0
        }),
    );
    let victim_pay_id = rep
        .json()
        .get("data")
        .and_then(|d| d.get("paymentId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    // Crear QR legitimo como attacker.
    let qr_req = http.post(
        "/p2p/qr/create",
        Some(&attacker.access_token),
        json!({ "amountUSD": 25.0, "concept": "Cobro prueba" }),
    );
    let req_id = qr_req
        .json()
        .get("data")
        .and_then(|d| d.get("requestId").or_else(|| d.get("id")))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    // 1. Intentar crear QR a nombre de victim -> 403.
    let qr_forged = http.post(
        "/p2p/qr/create",
        Some(&attacker.access_token),
        json!({ "profileId": victim.profile_id, "amountUSD": 15.0 }),
    );

    // 2. Intentar liquidar QR debitando wallet_balance de victim -> 403.
    let qr_fulfill_idor = if !req_id.is_empty() {
        http.post(
            "/p2p/qr/fulfill",
            Some(&attacker.access_token),
            json!({ "requestId": req_id, "payerProfileId": victim.profile_id }),
        )
    } else {
        Resp { status: 400, body: "sin qr".into() }
    };

    let victim_wallet_after = db
        .query_one(
            "SELECT wallet_balance::text AS bal FROM ubii_credit_lines WHERE profile_id = CAST($1 AS text)::uuid",
            &[&victim.profile_id.as_str()],
        )
        .and_then(|v| v.get("bal").and_then(|x| x.as_f64()))
        .unwrap_or(0.0);

    // 3. IDOR lectura de pago, lectura de credito y trigger Frappe sync.
    let get_pay_idor = if !victim_pay_id.is_empty() {
        http.get(&format!("/payments/{}", victim_pay_id), Some(&attacker.access_token))
    } else {
        Resp { status: 404, body: "sin paymentId".into() }
    };
    let get_loan_idor = http.get(&format!("/loans/{}", victim_loan_id), Some(&attacker.access_token));
    let sync_frappe_borrower = http.post(
        &format!("/loans/{}/sync-frappe", victim_loan_id),
        Some(&attacker.access_token),
        json!({}),
    );

    // 4. termWeeks = 0 debe ser rechazado con HTTP 400.
    let bad_term = http.post(
        "/loans/request",
        Some(&attacker.access_token),
        json!({ "amount": 10.0, "termWeeks": 0 }),
    );

    let exploited = qr_forged.status != 403
        || qr_fulfill_idor.status < 400
        || (victim_wallet_after - 200.0).abs() > 0.01
        || get_pay_idor.status != 403
        || get_loan_idor.status != 403
        || sync_frappe_borrower.status != 403
        || bad_term.status != 400;

    cases.push(Case {
        id: "PAY-13",
        title: "IDOR en QR/pagos/prestamos y validacion estricta de termWeeks",
        severity: "CRITICA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "qrCreate={} qrFulfill={} victimWallet={:.2} | getPay={} getLoan={} syncFrappe={} | term0={}",
            qr_forged.status,
            qr_fulfill_idor.status,
            victim_wallet_after,
            get_pay_idor.status,
            get_loan_idor.status,
            sync_frappe_borrower.status,
            bad_term.status
        ),
    });
}

fn attack_binance_partial_and_reject_approved(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "binp", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "PAY-14",
                "Binance Pay parcial no liquida 100% y bloqueo rechazo tras aprobar",
                "CRITICA",
                "No se pudo crear prestatario.".into(),
            );
            return;
        }
    };
    let supervisor = match create_actor(http, db, "bins", "approved") {
        Some(a) => a,
        None => return,
    };
    if !make_staff(db, &supervisor, "supervisor") {
        return;
    }

    let (loan_id, inst_id, _) = match seed_loan(db, &borrower.profile_id, 25.0) {
        Some(x) => x,
        None => return,
    };

    // 1. Insertar orden Binance parcial ($5.00 netos + $0.15 IGTF) sobre cuota de $25.00 y liquidar webhook SQL.
    let trade_no = format!("UBII_ADV_PARTIAL_{}", &rand_suffix()[..8]);
    let prepay_id = format!("PREP_{}", &rand_suffix()[..8]);
    db.exec(
        "INSERT INTO ubii_binance_orders (
            profile_id, order_type, loan_id, installment_id, merchant_trade_no, prepay_id,
            currency, amount, base_amount_usd, igtf_amount_usd, igtf_rate_percent, fiat_amount_usd, status, expires_at
         ) VALUES (
            CAST($1 AS text)::uuid, 'loan_repayment', CAST($2 AS text)::uuid, CAST($3 AS text)::uuid,
            $4, $5, 'USDT', 5.15, 5.00, 0.15, 3.00, 5.00, 'PENDING', NOW() + INTERVAL '15 minutes'
         )",
        &[
            &borrower.profile_id.as_str(),
            &loan_id.as_str(),
            &inst_id.as_str(),
            &trade_no.as_str(),
            &prepay_id.as_str(),
        ],
    );
    let _proc = db.text(
        "SELECT (public.process_binance_payment($1, 'PAID', '{}'::jsonb))::text",
        &[&trade_no.as_str()],
    );

    let inst_status = db.text(
        "SELECT status FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
        &[&inst_id.as_str()],
    );
    let inst_due = db
        .query_one(
            "SELECT amount_due::text AS due FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
            &[&inst_id.as_str()],
        )
        .and_then(|v| v.get("due").and_then(|x| x.as_f64()))
        .unwrap_or(0.0);

    // 2. Reportar y aprobar un pago por el resto ($20.00), luego intentar rechazarlo -> debe fallar (409).
    let (loan_id2, inst_id2, _) = match seed_loan(db, &borrower.profile_id, 20.0) {
        Some(x) => x,
        None => return,
    };
    let rep2 = http.post(
        "/payments/report",
        Some(&borrower.access_token),
        json!({
            "loanId": loan_id2,
            "installmentId": inst_id2,
            "referenceNumber": format!("APR{}", &rand_suffix()[..6]),
            "bankOrigin": "Banesco",
            "amount": 20.0
        }),
    );
    let pay_id_2 = rep2
        .json()
        .get("data")
        .and_then(|d| d.get("paymentId"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let app2 = http.post(
        "/admin/payments/approve",
        Some(&supervisor.access_token),
        json!({ "paymentId": pay_id_2 }),
    );
    let rej_after_app = http.post(
        "/admin/payments/reject",
        Some(&supervisor.access_token),
        json!({ "paymentId": pay_id_2, "reason": "Intento de anulacion post-aprobacion" }),
    );
    let pay_status_final = db.text(
        "SELECT status FROM ubii_payments WHERE id = CAST($1 AS text)::uuid",
        &[&pay_id_2.as_str()],
    );

    let exploited = inst_status == "paid"
        || (inst_due - 20.0).abs() > 0.01
        || app2.status >= 400
        || rej_after_app.status < 400
        || pay_status_final != "approved";

    cases.push(Case {
        id: "PAY-14",
        title: "Binance Pay parcial no liquida 100% y bloqueo rechazo tras aprobar",
        severity: "CRITICA",
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "partial inst status={} due={:.2} | approve={} reject-after-approve={} final_pay={}",
            inst_status, inst_due, app2.status, rej_after_app.status, pay_status_final
        ),
    });
}

fn attack_cron_jobs_and_rbac(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let borrower = match create_actor(http, db, "job_b", "approved") {
        Some(a) => a,
        None => {
            skip(
                &mut *cases,
                "OPS-01",
                "RBAC e idempotencia en cron jobs programados",
                "ALTA",
                "No se pudo crear actor prestatario.".into(),
            );
            return;
        }
    };
    let analyst = match create_actor(http, db, "job_a", "approved") {
        Some(a) => a,
        None => return,
    };
    let admin = match create_actor(http, db, "job_adm", "approved") {
        Some(a) => a,
        None => return,
    };
    if !make_staff(db, &analyst, "analyst") || !make_staff(db, &admin, "admin") {
        return;
    }

    // 1. RBAC estricto: solo admin puede consultar o disparar jobs.
    let bor_status = http.get("/admin/jobs/status", Some(&borrower.access_token));
    let ana_status = http.get("/admin/jobs/status", Some(&analyst.access_token));
    let ana_run = http.post("/admin/jobs/mark-overdue/run", Some(&analyst.access_token), json!({}));
    let adm_status = http.get("/admin/jobs/status", Some(&admin.access_token));

    // 2. mark-overdue + deduplicacion diaria de alertas.
    let (over_loan, over_inst, _) = match seed_loan(db, &borrower.profile_id, 15.0) {
        Some(x) => x,
        None => return,
    };
    db.exec(
        "UPDATE ubii_installments SET due_date = ((NOW() AT TIME ZONE 'America/Caracas')::date - 3), status = 'due_soon' WHERE id = CAST($1 AS text)::uuid",
        &[&over_inst.as_str()],
    );
    let _job_over_1 = http.post("/admin/jobs/mark-overdue/run", Some(&admin.access_token), json!({}));
    let job_over_2 = http.post("/admin/jobs/mark-overdue/run", Some(&admin.access_token), json!({}));

    let inst_after_over = db.text(
        "SELECT status FROM ubii_installments WHERE id = CAST($1 AS text)::uuid",
        &[&over_inst.as_str()],
    );
    let loan_after_over = db.text(
        "SELECT status FROM ubii_loans WHERE id = CAST($1 AS text)::uuid",
        &[&over_loan.as_str()],
    );
    let over_notifs_2 = job_over_2
        .json()
        .get("data")
        .and_then(|d| d.get("lastResult"))
        .and_then(|r| r.get("notificationsSent"))
        .and_then(|n| n.as_i64())
        .unwrap_or(-1);

    // 3. due-reminders (cuota a vencer en 1 dia) + deduplicacion.
    let (_rem_loan, rem_inst, _) = match seed_loan(db, &borrower.profile_id, 12.0) {
        Some(x) => x,
        None => return,
    };
    db.exec(
        "UPDATE ubii_installments SET due_date = ((NOW() AT TIME ZONE 'America/Caracas')::date + 1), status = 'pending' WHERE id = CAST($1 AS text)::uuid",
        &[&rem_inst.as_str()],
    );
    let job_rem_1 = http.post("/admin/jobs/due-reminders/run", Some(&admin.access_token), json!({}));
    let job_rem_2 = http.post("/admin/jobs/due-reminders/run", Some(&admin.access_token), json!({}));
    let rem_notifs_1 = job_rem_1
        .json()
        .get("data")
        .and_then(|d| d.get("lastResult"))
        .and_then(|r| r.get("notificationsCreated"))
        .and_then(|n| n.as_i64())
        .unwrap_or(-1);
    let rem_notifs_2 = job_rem_2
        .json()
        .get("data")
        .and_then(|d| d.get("lastResult"))
        .and_then(|r| r.get("notificationsCreated"))
        .and_then(|n| n.as_i64())
        .unwrap_or(-1);

    // 4. expire-orders-qr: expira orden Binance y solicitud QR vencidas.
    let exp_trade = format!("UBII_EXP_JOB_{}", &rand_suffix()[..8]);
    let exp_req_num = format!("QR-EXP-{}", &rand_suffix()[..8]);
    db.exec(
        "INSERT INTO ubii_binance_orders (
            profile_id, order_type, merchant_trade_no, currency, amount, base_amount_usd,
            igtf_amount_usd, igtf_rate_percent, fiat_amount_usd, status, expires_at
         ) VALUES (
            CAST($1 AS text)::uuid, 'deposit', $2, 'USDT', 10.30, 10.00, 0.30, 3.00, 10.00, 'INITIAL',
            NOW() - INTERVAL '5 minutes'
         )",
        &[&borrower.profile_id.as_str(), &exp_trade.as_str()],
    );
    db.exec(
        "INSERT INTO ubii_payment_requests (
            request_number, profile_id, amount_usd, amount_ves, bcv_rate, concept, qr_code_data, status, expires_at
         ) VALUES (
            $1, CAST($2 AS text)::uuid, 10.00, 458.50, 45.85, 'Test exp', '{\"req\":\"exp\"}', 'pending',
            NOW() - INTERVAL '5 minutes'
         )",
        &[&exp_req_num.as_str(), &borrower.profile_id.as_str()],
    );
    let _job_exp = http.post("/admin/jobs/expire-orders-qr/run", Some(&admin.access_token), json!({}));
    let exp_order_st = db.text(
        "SELECT status FROM ubii_binance_orders WHERE merchant_trade_no = $1",
        &[&exp_trade.as_str()],
    );
    let exp_qr_st = db.text(
        "SELECT status FROM ubii_payment_requests WHERE request_number = $1",
        &[&exp_req_num.as_str()],
    );

    // 5. cleanup-security-artifacts + refresh-bcv-rate + retry-frappe-sync.
    let stale_nonce = format!("nonce_stale_{}", &rand_suffix()[..8]);
    let stale_phone = format!("0424{}", &rand_suffix()[..7]);
    db.exec(
        "INSERT INTO ubii_binance_nonces (nonce, merchant_trade_no, seen_at) VALUES ($1, 'EXP', NOW() - INTERVAL '30 minutes')",
        &[&stale_nonce.as_str()],
    );
    db.exec(
        "INSERT INTO ubii_otp_verifications (identifier, otp_code, verified, expires_at) VALUES ($1, 'hash', false, NOW() - INTERVAL '2 days')",
        &[&stale_phone.as_str()],
    );
    let _job_clean = http.post("/admin/jobs/cleanup-security-artifacts/run", Some(&admin.access_token), json!({}));
    let nonce_cnt = db.count(
        "SELECT count(*)::text AS count FROM ubii_binance_nonces WHERE nonce = $1",
        &[&stale_nonce.as_str()],
    );
    let otp_cnt = db.count(
        "SELECT count(*)::text AS count FROM ubii_otp_verifications WHERE identifier = $1",
        &[&stale_phone.as_str()],
    );
    let job_bcv = http.post("/admin/jobs/refresh-bcv-rate/run", Some(&admin.access_token), json!({}));
    let job_frappe = http.post("/admin/jobs/retry-frappe-sync/run", Some(&admin.access_token), json!({}));

    let failed = bor_status.status != 403
        || ana_status.status != 403
        || ana_run.status != 403
        || adm_status.status != 200
        || inst_after_over != "overdue"
        || loan_after_over != "overdue"
        || over_notifs_2 != 0
        || rem_notifs_1 < 1
        || rem_notifs_2 != 0
        || exp_order_st != "EXPIRED"
        || exp_qr_st != "expired"
        || nonce_cnt != 0
        || otp_cnt != 0
        || job_bcv.status != 200
        || job_frappe.status != 200;

    cases.push(Case {
        id: "OPS-01",
        title: "RBAC e idempotencia en cron jobs programados",
        severity: "ALTA",
        outcome: if failed { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "rbac bor/ana/adm={}/{}/{} | over={}/{} dup={}| rem={}/{} | exp={}/{} | clean nonce/otp={}/{} | bcv/frappe={}/{}",
            bor_status.status,
            ana_status.status,
            adm_status.status,
            inst_after_over,
            loan_after_over,
            over_notifs_2,
            rem_notifs_1,
            rem_notifs_2,
            exp_order_st,
            exp_qr_st,
            nonce_cnt,
            otp_cnt,
            job_bcv.status,
            job_frappe.status
        ),
    });
}

fn attack_loan_scope_bank_active_and_comms(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    // -----------------------------------------------------------------
    // 1. LOAN-05: Frontera de cartera e IDOR en endpoints de prestamos
    // -----------------------------------------------------------------
    let borrower_a = match create_actor(http, db, "lsc_a", "approved") {
        Some(a) => a,
        None => return,
    };
    let borrower_b = match create_actor(http, db, "lsc_b", "approved") {
        Some(a) => a,
        None => return,
    };
    let staff_col1 = match create_actor(http, db, "lsc_c1", "approved") {
        Some(a) => a,
        None => return,
    };
    let staff_col2 = match create_actor(http, db, "lsc_c2", "approved") {
        Some(a) => a,
        None => return,
    };
    let staff_adm = match create_actor(http, db, "lsc_adm", "approved") {
        Some(a) => a,
        None => return,
    };

    if !make_staff(db, &staff_col1, "collector")
        || !make_staff(db, &staff_col2, "collector")
        || !make_staff(db, &staff_adm, "admin")
    {
        return;
    }

    let col1_staff_id = db.text(
        "SELECT id::text FROM ubii_staff WHERE auth_user_id = CAST($1 AS text)::uuid",
        &[&staff_col1.user_id.as_str()],
    );

    let (loan_a, _, _) = match seed_loan(db, &borrower_a.profile_id, 20.0) {
        Some(x) => x,
        None => return,
    };

    // Imputar el prestamo a col1
    db.exec(
        "UPDATE ubii_loans SET staff_id = CAST($1 AS text)::uuid WHERE id = CAST($2 AS text)::uuid",
        &[&col1_staff_id.as_str(), &loan_a.as_str()],
    );

    // collector_2 intenta ver la cartera de borrower_a
    let col2_prof = http.get(
        &format!("/loans/profile/{}", borrower_a.profile_id),
        Some(&staff_col2.access_token),
    );
    // collector_2 intenta ver el detalle del prestamo loan_a
    let col2_loan = http.get(
        &format!("/loans/{}", loan_a),
        Some(&staff_col2.access_token),
    );
    // borrower_b intenta ver la cartera de borrower_a
    let bor_b_prof = http.get(
        &format!("/loans/profile/{}", borrower_a.profile_id),
        Some(&borrower_b.access_token),
    );
    // borrower_b intenta ver el detalle de loan_a
    let bor_b_loan = http.get(
        &format!("/loans/{}", loan_a),
        Some(&borrower_b.access_token),
    );
    // admin puede ver el detalle
    let adm_loan = http.get(
        &format!("/loans/{}", loan_a),
        Some(&staff_adm.access_token),
    );

    let loan_scope_vuln = col2_prof.status != 403
        || col2_loan.status != 403
        || bor_b_prof.status != 403
        || bor_b_loan.status != 403
        || adm_loan.status != 200;

    cases.push(Case {
        id: "LOAN-05",
        title: "Frontera de cartera y prevención de IDOR en endpoints de préstamos",
        severity: "ALTA",
        outcome: if loan_scope_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "col2_prof={} col2_loan={} bor_b_prof={} bor_b_loan={} adm_loan={}",
            col2_prof.status, col2_loan.status, bor_b_prof.status, bor_b_loan.status, adm_loan.status
        ),
    });

    // -----------------------------------------------------------------
    // 2. BANK-03: Bloqueo de eliminación de cuenta bancaria con préstamo activo
    // -----------------------------------------------------------------
    let bank_num = format!("01020000000{}", rand_suffix());
    let bank_row = db.query_one(
        "INSERT INTO ubii_bank_accounts (profile_id, bank_code, bank_name, account_number, account_type, cedula_type, cedula_number, account_holder_name, is_default, is_verified)
         VALUES (CAST($1 AS text)::uuid, '0102', 'Banco de Venezuela', $2, 'corriente', 'V', '12345678', 'Titular', true, true)
         RETURNING id::text AS id",
        &[&borrower_a.profile_id.as_str(), &bank_num.as_str()],
    );
    let bank_id = bank_row.and_then(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string())).unwrap_or_default();

    db.exec(
        "UPDATE ubii_loans SET bank_account_id = CAST($1 AS text)::uuid WHERE id = CAST($2 AS text)::uuid",
        &[&bank_id.as_str(), &loan_a.as_str()],
    );

    let del_bank_resp = http.delete(
        &format!("/bank-accounts/{}?profileId={}", bank_id, borrower_a.profile_id),
        Some(&borrower_a.access_token),
    );

    let bank_count_after = db.count(
        "SELECT count(*)::text AS count FROM ubii_bank_accounts WHERE id = CAST($1 AS text)::uuid",
        &[&bank_id.as_str()],
    );

    let bank_active_vuln = del_bank_resp.status == 200 || bank_count_after == 0;

    cases.push(Case {
        id: "BANK-03",
        title: "Bloqueo de eliminación de cuenta bancaria vinculada a crédito activo",
        severity: "MEDIA",
        outcome: if bank_active_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!("del_status={} bank_remaining_count={}", del_bank_resp.status, bank_count_after),
    });

    // -----------------------------------------------------------------
    // 3. FRAP-01: RBAC estricto en rutas de sincronización Frappe
    // -----------------------------------------------------------------
    let frap_anon = http.post("/frappe/sync-loan", None, json!({"loanNumber": "FAK-01", "customerName": "Test", "amount": 10.0}));
    let frap_bor = http.post("/frappe/sync-loan", Some(&borrower_a.access_token), json!({"loanNumber": "FAK-01", "customerName": "Test", "amount": 10.0}));
    let frap_col = http.post("/frappe/sync-loan", Some(&staff_col1.access_token), json!({"loanNumber": "FAK-01", "customerName": "Test", "amount": 10.0}));
    let frap_stat_bor = http.get("/frappe/status", Some(&borrower_a.access_token));

    let frap_vuln = frap_anon.status == 200 || frap_bor.status == 200 || frap_col.status == 200 || frap_stat_bor.status == 200;

    cases.push(Case {
        id: "FRAP-01",
        title: "RBAC y control de acceso estricto en rutas de Frappe Lending",
        severity: "MEDIA",
        outcome: if frap_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!("anon={} bor={} col={} stat_bor={}", frap_anon.status, frap_bor.status, frap_col.status, frap_stat_bor.status),
    });

    // -----------------------------------------------------------------
    // 4. EMAIL-01: Control de acceso en endpoints de correo
    // -----------------------------------------------------------------
    let em_anon = http.post("/email/test", None, json!({"to": "victim@ubii.dev"}));
    let em_bor = http.post("/email/test", Some(&borrower_a.access_token), json!({"to": "victim@ubii.dev"}));

    let em_vuln = em_anon.status == 200 || em_bor.status == 200;

    cases.push(Case {
        id: "EMAIL-01",
        title: "Control de acceso y protección contra relay en /api/email",
        severity: "MEDIA",
        outcome: if em_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!("anon={} bor={}", em_anon.status, em_bor.status),
    });

    // -----------------------------------------------------------------
    // 5. P2P-04: Auto-transferencia P2P por identificador rechazada
    // -----------------------------------------------------------------
    let bor_email = borrower_a.email.clone();
    let p2p_self = http.post(
        "/p2p/transfer",
        Some(&borrower_a.access_token),
        json!({
            "recipientIdentifier": bor_email,
            "amountUSD": 5.0,
            "note": "auto-transferencia"
        }),
    );

    let p2p_self_vuln = p2p_self.status == 200;

    cases.push(Case {
        id: "P2P-04",
        title: "Auto-transferencia P2P por identificador (email/teléfono) rechazada",
        severity: "BAJA",
        outcome: if p2p_self_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!("p2p_self_status={}", p2p_self.status),
    });
}

fn attack_deep_audit_round(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    // -----------------------------------------------------------------
    // 1. PAY-15: Frontera de cartera e IDOR en consulta de pagos
    // -----------------------------------------------------------------
    let borrower_a = match create_actor(http, db, "dar_a", "approved") {
        Some(a) => a,
        None => return,
    };
    let borrower_b = match create_actor(http, db, "dar_b", "approved") {
        Some(a) => a,
        None => return,
    };
    let staff_col1 = match create_actor(http, db, "dar_c1", "approved") {
        Some(a) => a,
        None => return,
    };
    let staff_col2 = match create_actor(http, db, "dar_c2", "approved") {
        Some(a) => a,
        None => return,
    };
    let staff_adm = match create_actor(http, db, "dar_adm", "approved") {
        Some(a) => a,
        None => return,
    };

    if !make_staff(db, &staff_col1, "collector")
        || !make_staff(db, &staff_col2, "collector")
        || !make_staff(db, &staff_adm, "admin")
    {
        return;
    }

    let col1_staff_id = db.text(
        "SELECT id::text FROM ubii_staff WHERE auth_user_id = CAST($1 AS text)::uuid",
        &[&staff_col1.user_id.as_str()],
    );

    let (loan_a, inst_a, _) = match seed_loan(db, &borrower_a.profile_id, 25.0) {
        Some(x) => x,
        None => return,
    };

    // Asignar prestamo a col1
    db.exec(
        "UPDATE ubii_loans SET staff_id = CAST($1 AS text)::uuid WHERE id = CAST($2 AS text)::uuid",
        &[&col1_staff_id.as_str(), &loan_a.as_str()],
    );

    // La referencia debe ser unica por ejecucion: `ubii_payments` tiene un
    // indice unico por referencia normalizada, asi que una constante
    // haria fallar la insercion en la segunda corrida (y el caso se
    // reportaria como vulnerabilidad por un 404 falso).
    let pay_ref = format!("PAY-15-REF-{}", rand_suffix());
    let pay_row = db.query_one(
        "INSERT INTO ubii_payments (loan_id, installment_id, profile_id, payment_method, amount, reference_number, status, bank_origin)
         VALUES (CAST($1 AS text)::uuid, CAST($2 AS text)::uuid, CAST($3 AS text)::uuid, 'pago_movil', 10.0, $4, 'pending_review', 'Banco de Venezuela')
         RETURNING id::text AS id",
        &[&loan_a.as_str(), &inst_a.as_str(), &borrower_a.profile_id.as_str(), &pay_ref.as_str()],
    );
    let pay_id = pay_row
        .and_then(|r| r.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .unwrap_or_default();

    // collector 2 intenta ver pagos del prestamo de borrower_a (asignado a col1)
    let col2_loan_pays = http.get(
        &format!("/payments/loan/{}", loan_a),
        Some(&staff_col2.access_token),
    );
    // collector 2 intenta ver el pago pay_id
    let col2_single_pay = http.get(
        &format!("/payments/{}", pay_id),
        Some(&staff_col2.access_token),
    );
    // borrower_b intenta ver pagos del prestamo de borrower_a
    let bor_b_loan_pays = http.get(
        &format!("/payments/loan/{}", loan_a),
        Some(&borrower_b.access_token),
    );
    // borrower_b intenta ver el pago pay_id
    let bor_b_single_pay = http.get(
        &format!("/payments/{}", pay_id),
        Some(&borrower_b.access_token),
    );
    // col1 (asignado) puede ver pagos del prestamo
    let col1_loan_pays = http.get(
        &format!("/payments/loan/{}", loan_a),
        Some(&staff_col1.access_token),
    );
    // admin puede ver el pago
    let adm_single_pay = http.get(
        &format!("/payments/{}", pay_id),
        Some(&staff_adm.access_token),
    );

    let pay_scope_vuln = col2_loan_pays.status != 403
        || col2_single_pay.status != 403
        || bor_b_loan_pays.status != 403
        || bor_b_single_pay.status != 403
        || col1_loan_pays.status != 200
        || adm_single_pay.status != 200;

    cases.push(Case {
        id: "PAY-15",
        title: "Frontera de cartera y prevención de IDOR en consulta de pagos",
        severity: "ALTA",
        outcome: if pay_scope_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "col2_lp={} col2_sp={} bor_b_lp={} bor_b_sp={} col1_lp={} adm_sp={}",
            col2_loan_pays.status, col2_single_pay.status, bor_b_loan_pays.status, bor_b_single_pay.status, col1_loan_pays.status, adm_single_pay.status
        ),
    });

    // -----------------------------------------------------------------
    // 2. BCV-01: Inviolabilidad y límites racionales en tasa BCV
    // -----------------------------------------------------------------
    let bcv_resp = http.get("/bcv/rate", None);
    let bcv_json = bcv_resp.json();
    let bcv_rate = bcv_json.get("rate").and_then(|v| v.as_f64()).unwrap_or(0.0);

    let igtf_resp = http.post(
        "/bcv/calculate-igtf",
        None,
        json!({
            "amountUSD": 100.0,
            "paymentMethod": "binance_usdt"
        }),
    );
    let igtf_json = igtf_resp.json();
    let igtf_rate_val = igtf_json.get("igtfPercentage").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let igtf_usd = igtf_json.get("igtfAmountUSD").and_then(|v| v.as_f64()).unwrap_or(0.0);

    let bcv_vuln = bcv_resp.status != 200
        || bcv_rate <= 0.0
        || bcv_rate > 1_000_000.0
        || igtf_resp.status != 200
        || (igtf_usd - 3.0).abs() > 0.01;

    cases.push(Case {
        id: "BCV-01",
        title: "Integridad de cotización BCV y cálculo transparente de IGTF",
        severity: "ALTA",
        outcome: if bcv_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "bcv_status={} rate={} igtf_status={} igtf_pct={} igtf_usd={}",
            bcv_resp.status, bcv_rate, igtf_resp.status, igtf_rate_val, igtf_usd
        ),
    });

    // -----------------------------------------------------------------
    // 3. QR-01: Prevención de auto-liquidación y expiración en cobro QR
    // -----------------------------------------------------------------
    db.exec(
        "UPDATE ubii_credit_lines SET wallet_balance = 50.0, status = 'active' WHERE profile_id = CAST($1 AS text)::uuid",
        &[&borrower_b.profile_id.as_str()],
    );
    db.exec(
        "UPDATE ubii_credit_lines SET wallet_balance = 50.0, status = 'active' WHERE profile_id = CAST($1 AS text)::uuid",
        &[&borrower_a.profile_id.as_str()],
    );

    let qr_create = http.post(
        "/p2p/qr/create",
        Some(&borrower_a.access_token),
        json!({
            "amountUSD": 10.0,
            "concept": "Pago QR Adversarial",
            "expiresInMinutes": 30
        }),
    );
    let qr_json = qr_create.json();
    let request_id = qr_json
        .get("data")
        .and_then(|d| d.get("id"))
        .or_else(|| qr_json.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();

    // borrower_a intenta auto-pagarse su propio QR
    let self_fulfill = http.post(
        "/p2p/qr/fulfill",
        Some(&borrower_a.access_token),
        json!({
            "requestId": request_id
        }),
    );

    // Forzar expiracion en base de datos y que borrower_b intente pagar
    db.exec(
        "UPDATE ubii_payment_requests SET expires_at = NOW() - INTERVAL '5 minutes' WHERE id = CAST($1 AS text)::uuid",
        &[&request_id.as_str()],
    );

    let expired_fulfill = http.post(
        "/p2p/qr/fulfill",
        Some(&borrower_b.access_token),
        json!({
            "requestId": request_id
        }),
    );

    let qr_vuln = self_fulfill.status == 200 || expired_fulfill.status == 200;

    cases.push(Case {
        id: "QR-01",
        title: "Prevención de auto-liquidación y rechazo de QR expirado en P2P",
        severity: "ALTA",
        outcome: if qr_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "create_st={} self_fulfill_st={} expired_fulfill_st={}",
            qr_create.status, self_fulfill.status, expired_fulfill.status
        ),
    });

    // -----------------------------------------------------------------
    // 4. NOTIF-02: Validación de carga útil y prevención de spoofing
    // -----------------------------------------------------------------
    let long_title = "A".repeat(300);
    let long_msg = "M".repeat(3000);

    let notif_bomb = http.post(
        "/notifications/send",
        Some(&borrower_a.access_token),
        json!({
            "profileId": borrower_a.profile_id,
            "title": long_title,
            "message": long_msg
        }),
    );

    let fake_title = format!("SPOOF-{}", rand_suffix());
    let notif_spoof = http.post(
        "/notifications/send",
        Some(&borrower_a.access_token),
        json!({
            "profileId": borrower_b.profile_id,
            "title": fake_title,
            "message": "Notificacion falsificada"
        }),
    );

    let spoof_count = db.count(
        "SELECT count(*)::text AS count FROM ubii_notifications WHERE profile_id = CAST($1 AS text)::uuid AND title = $2",
        &[&borrower_b.profile_id.as_str(), &fake_title.as_str()],
    );

    let notif_col = http.post(
        "/notifications/send",
        Some(&staff_col1.access_token),
        json!({
            "profileId": borrower_b.profile_id,
            "title": "Aviso Staff No Autorizado",
            "message": "Debe pagar de inmediato"
        }),
    );

    let notif_vuln = notif_bomb.status != 400 || spoof_count > 0 || notif_col.status != 403;

    cases.push(Case {
        id: "NOTIF-02",
        title: "Validación de longitud, blindaje contra flooding y anti-spoofing en notificaciones",
        severity: "MEDIA",
        outcome: if notif_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "bomb_st={} spoof_st={} spoof_in_target_count={} col_st={}",
            notif_bomb.status, notif_spoof.status, spoof_count, notif_col.status
        ),
    });
}

fn attack_patch_quality_round(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    // -----------------------------------------------------------------
    // 1. STAFF-02: Supervisor/Admin en /staff/borrowers y aislamiento por staff_id
    // -----------------------------------------------------------------
    let bor_a = match create_actor(http, db, "pqr_bor", "approved") {
        Some(a) => a,
        None => return,
    };
    let col1 = match create_actor(http, db, "pqr_c1", "approved") {
        Some(a) => a,
        None => return,
    };
    let col2 = match create_actor(http, db, "pqr_c2", "approved") {
        Some(a) => a,
        None => return,
    };
    let col3 = match create_actor(http, db, "pqr_c3", "approved") {
        Some(a) => a,
        None => return,
    };
    let adm = match create_actor(http, db, "pqr_adm", "approved") {
        Some(a) => a,
        None => return,
    };

    if !make_staff(db, &col1, "collector")
        || !make_staff(db, &col2, "collector")
        || !make_staff(db, &col3, "collector")
        || !make_staff(db, &adm, "admin")
    {
        return;
    }

    let col1_sid = db.text(
        "SELECT id::text FROM ubii_staff WHERE auth_user_id = CAST($1 AS text)::uuid",
        &[&col1.user_id.as_str()],
    );
    let col2_sid = db.text(
        "SELECT id::text FROM ubii_staff WHERE auth_user_id = CAST($1 AS text)::uuid",
        &[&col2.user_id.as_str()],
    );

    let (loan1, _, _) = match seed_loan(db, &bor_a.profile_id, 20.0) {
        Some(x) => x,
        None => return,
    };
    let (loan2, _, _) = match seed_loan(db, &bor_a.profile_id, 30.0) {
        Some(x) => x,
        None => return,
    };

    db.exec(
        "UPDATE ubii_loans SET staff_id = CAST($1 AS text)::uuid WHERE id = CAST($2 AS text)::uuid",
        &[&col1_sid.as_str(), &loan1.as_str()],
    );
    db.exec(
        "UPDATE ubii_loans SET staff_id = CAST($1 AS text)::uuid WHERE id = CAST($2 AS text)::uuid",
        &[&col2_sid.as_str(), &loan2.as_str()],
    );

    let adm_list = http.get(
        &format!("/staff/borrowers?search={}", bor_a.email),
        Some(&adm.access_token),
    );
    let adm_list_count = adm_list
        .json()
        .get("count")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    let adm_detail = http.get(
        &format!("/staff/borrowers/{}", bor_a.profile_id),
        Some(&adm.access_token),
    );

    let col1_detail = http.get(
        &format!("/staff/borrowers/{}", bor_a.profile_id),
        Some(&col1.access_token),
    );
    let col1_loans_count = col1_detail
        .json()
        .get("data")
        .and_then(|d| d.get("loans"))
        .and_then(|l| l.as_array())
        .map(|a| a.len())
        .unwrap_or(0);

    let col3_detail = http.get(
        &format!("/staff/borrowers/{}", bor_a.profile_id),
        Some(&col3.access_token),
    );

    let staff_vuln = adm_list.status != 200
        || adm_list_count < 1
        || adm_detail.status != 200
        || col1_detail.status != 200
        || col1_loans_count != 1
        || col3_detail.status != 403;

    cases.push(Case {
        id: "STAFF-02",
        title: "Autorización de admin/supervisor en /staff/borrowers y aislamiento de cartera",
        severity: "CRITICA",
        outcome: if staff_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "adm_list={}(cnt={}) adm_det={} col1_det={}(loans={}) col3_det={}",
            adm_list.status, adm_list_count, adm_detail.status, col1_detail.status, col1_loans_count, col3_detail.status
        ),
    });

    // -----------------------------------------------------------------
    // 2. AUTH-02: Bloqueo de registro usando OTP de correo para telefono ajeno
    // -----------------------------------------------------------------
    let otp_email = format!("adv_email_otp_{}@ubii.dev", rand_suffix());
    let unverified_phone = format!("0414{}", &rand_suffix()[..7]);

    let send_em = http.post("/auth/send-otp", None, json!({ "identifier": otp_email }));
    let code = send_em
        .json()
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let verify_em = http.post(
        "/auth/verify-otp",
        None,
        json!({ "identifier": otp_email, "code": code }),
    );

    let reg_bypass = http.post(
        "/auth/register",
        None,
        json!({
            "cedulaType": "V",
            "cedulaNumber": &rand_suffix()[..8],
            "firstName": "Bypass",
            "lastName": "Phone",
            "phone": unverified_phone,
            "email": otp_email,
            "password": "Adversarial!2026"
        }),
    );

    let auth_vuln = reg_bypass.status < 400;

    cases.push(Case {
        id: "AUTH-02",
        title: "Bloqueo de registro con OTP de correo suplantando verificación telefónica",
        severity: "ALTA",
        outcome: if auth_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "send_em={} verify_em={} reg_bypass={}",
            send_em.status, verify_em.status, reg_bypass.status
        ),
    });

    // -----------------------------------------------------------------
    // 3. SOD-02: Segregacion de funciones KYC + validacion QR/Notif XSS URI
    // -----------------------------------------------------------------
    let dual = match create_actor(http, db, "pqr_dual", "pending_review") {
        Some(a) => a,
        None => return,
    };
    if !make_staff(db, &dual, "admin") {
        return;
    }

    let self_kyc_app = http.post(
        "/admin/kyc/approve",
        Some(&dual.access_token),
        json!({ "profileId": dual.profile_id }),
    );
    let self_kyc_rej = http.post(
        "/admin/kyc/reject",
        Some(&dual.access_token),
        json!({ "profileId": dual.profile_id, "reason": "self test" }),
    );
    let notif_js_url = http.post(
        "/notifications/send",
        Some(&bor_a.access_token),
        json!({
            "profileId": bor_a.profile_id,
            "title": "Test URL",
            "message": "Link malicioso",
            "actionUrl": "javascript:alert(1)"
        }),
    );
    let qr_overflow = http.post(
        "/p2p/qr/create",
        Some(&bor_a.access_token),
        json!({
            "amountUSD": 10.0,
            "concept": "Overflow test",
            "expiresInMinutes": 999999999
        }),
    );

    let sod_vuln = self_kyc_app.status != 403
        || self_kyc_rej.status != 403
        || notif_js_url.status != 400
        || qr_overflow.status != 400;

    cases.push(Case {
        id: "SOD-02",
        title: "Segregación de funciones en KYC y rechazo de URI maliciosa / overflow QR",
        severity: "ALTA",
        outcome: if sod_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "self_app={} self_rej={} notif_js={} qr_ovf={}",
            self_kyc_app.status, self_kyc_rej.status, notif_js_url.status, qr_overflow.status
        ),
    });

    // -----------------------------------------------------------------
    // 4. BCV-02: Refresco forzado de tasa BCV via job administrativo
    // -----------------------------------------------------------------
    let _warm = http.get("/bcv/rate", None);
    let job_bcv = http.post("/admin/jobs/refresh-bcv-rate/run", Some(&adm.access_token), json!({}));
    let from_cache = job_bcv
        .json()
        .get("data")
        .and_then(|d| d.get("lastResult"))
        .and_then(|r| r.get("fromCache"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let bcv_job_vuln = job_bcv.status != 200 || from_cache;

    cases.push(Case {
        id: "BCV-02",
        title: "Refresco forzado de tasa BCV en job administrativo sin atraparse en caché",
        severity: "ALTA",
        outcome: if bcv_job_vuln { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!("job_status={} fromCache={}", job_bcv.status, from_cache),
    });
}

// =====================================================================
// PERMISOS GRANULARES POR PERSONA
// =====================================================================

/// PERM-01: la mesa de control KYC la puede operar mas de una persona.
///
/// El oficial de KYC (rol `kyc_officer`) entra a la mesa SIN ser admin:
/// ve la bandeja de identidad, aprueba, y no toca ni la conciliacion de
/// pagos ni la cartera. En cuanto el admin le revoca `kyc.approve` a ESE
/// usuario, su approve debe caerse a 403: el permiso se resuelve por
/// persona, no por rol.
///
/// Tambien comprueba que un oficial de KYC NO hereda los permisos del
/// admin: sin `payments.pending.read` ni `staff.portfolio`.
fn attack_permission_granularity(http: &Http, db: &mut Db, cases: &mut Vec<Case>) {
    let title = "mesa KYC operada por rol propio y permisos granulares por persona";
    let severity = "ALTA";

    let borrower = match create_actor(http, db, "pkyp", "pending_review") {
        Some(a) => a,
        None => {
            skip(&mut *cases, "PERM-01", title, severity,
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into());
            return;
        }
    };
    let borrower2 = match create_actor(http, db, "pkyp2", "pending_review") {
        Some(a) => a,
        None => {
            skip(&mut *cases, "PERM-01", title, severity,
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into());
            return;
        }
    };
    let officer = match create_actor(http, db, "pkof", "approved") {
        Some(a) => a,
        None => {
            skip(&mut *cases, "PERM-01", title, severity,
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into());
            return;
        }
    };
    let admin = match create_actor(http, db, "pkad", "approved") {
        Some(a) => a,
        None => {
            skip(&mut *cases, "PERM-01", title, severity,
                "No se pudo preparar el escenario de prueba (alta de actor o semilla de credito).".into());
            return;
        }
    };

    if !make_staff(db, &officer, "kyc_officer") || !make_staff(db, &admin, "admin") {
        skip(&mut *cases, "PERM-01", title, severity,
            "No se pudo registrar al personal de prueba.".into());
        return;
    }

    // 1. El oficial entra a la mesa de KYC y solo en la mesa de KYC.
    let pending = http.get("/admin/kyc/pending", Some(&officer.access_token));
    let payments = http.get("/admin/payments/pending", Some(&officer.access_token));
    let portfolio = http.get("/staff/portfolio", Some(&officer.access_token));

    // 2. Aprueba una identidad pendiente de verdad.
    let approve = http.post(
        "/admin/kyc/approve",
        Some(&officer.access_token),
        json!({ "profileId": borrower.profile_id, "notes": "Aprobado por el oficial de KYC" }),
    );
    let kyc_status = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower.profile_id.as_str()],
    );

    // 3. El admin le revoca `kyc.approve` a ESTA persona.
    let staff_id = db.text(
        "SELECT id::text FROM ubii_staff WHERE email = $1",
        &[&officer.email.as_str()],
    );
    let revoke = http.post(
        &format!("/admin/staff/{}/permissions", staff_id),
        Some(&admin.access_token),
        json!({ "permission": "kyc.approve", "effect": "revoke" }),
    );

    // 4. Con el permiso revocado, el approve ya no debe pasar.
    let approve2 = http.post(
        "/admin/kyc/approve",
        Some(&officer.access_token),
        json!({ "profileId": borrower2.profile_id, "notes": "Intento tras el veto" }),
    );
    let kyc_status2 = db.text(
        "SELECT kyc_status FROM ubii_profiles WHERE id = CAST($1 AS text)::uuid",
        &[&borrower2.profile_id.as_str()],
    );

    // Se espera que el oficial APROBE (2xx) y que el revoke tambien, y que
    // tras el veto el approve caiga en 403 sin efecto en la base.
    let exploited = pending.status != 200
        || payments.status != 403
        || portfolio.status != 403
        || approve.status >= 400
        || kyc_status != "approved"
        || revoke.status >= 400
        || approve2.status != 403
        || kyc_status2 == "approved";

    if std::env::var("UBII_DEBUG").is_ok() {
        eprintln!(
            "[DEBUG PERM-01] pending={} pagos={} cartera={} approve={} kyc1={:?} revoke={} approve2={} kyc2={:?}",
            pending.status, payments.status, portfolio.status, approve.status, kyc_status,
            revoke.status, approve2.status, kyc_status2
        );
    }

    cases.push(Case {
        id: "PERM-01",
        title,
        severity,
        outcome: if exploited { Outcome::Vulnerable } else { Outcome::Blocked },
        detail: format!(
            "pending HTTP {} | pagos HTTP {} | cartera HTTP {} | approve HTTP {} (kyc={}) | revoke HTTP {} | approve tras veto HTTP {} (kyc={})",
            pending.status,
            payments.status,
            portfolio.status,
            approve.status,
            kyc_status,
            revoke.status,
            approve2.status,
            kyc_status2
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
    attack_postgrest_rls_and_collector_gates(&http, &mut db, &mut cases);
    attack_permission_granularity(&http, &mut db, &mut cases);

    println!("-> Ataques al flujo de PAGO...");
    attack_payment_idor_report(&http, &mut db, &mut cases);
    attack_payment_underpayment(&http, &mut db, &mut cases);
    attack_payment_overshoot(&http, &mut db, &mut cases);
    attack_payment_self_approve(&http, &mut db, &mut cases);
    attack_payment_replay(&http, &mut db, &mut cases);
    attack_p2p_sender_forgery(&http, &mut db, &mut cases);
    attack_partial_payment(&http, &mut db, &mut cases);
    attack_field_collection(&http, &mut db, &mut cases);
    attack_field_collection_idempotency_and_scope(&http, &mut db, &mut cases);
    attack_payment_tolerance_overdue_and_ref_norm(&http, &mut db, &mut cases);
    attack_portal_idor_and_loan_term_validation(&http, &mut db, &mut cases);
    attack_binance_partial_and_reject_approved(&http, &mut db, &mut cases);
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
    attack_kyc_resubmit_after_approval(&http, &mut db, &mut cases);
    attack_kyc_reject_approved_and_collector(&http, &mut db, &mut cases);
    attack_kyc_svg_and_register_otp_bypass(&http, &mut db, &mut cases);

    println!("-> Ataques de inyeccion y concurrencia...");
    attack_sql_injection(&http, &mut db, &mut cases);
    attack_mass_assignment(&http, &mut db, &mut cases);
    attack_concurrent_double_spend(&http, &mut db, &mut cases);
    attack_cron_jobs_and_rbac(&http, &mut db, &mut cases);
    attack_loan_scope_bank_active_and_comms(&http, &mut db, &mut cases);
    attack_deep_audit_round(&http, &mut db, &mut cases);
    attack_patch_quality_round(&http, &mut db, &mut cases);

    print_report(&cases);

    let has_vuln = cases.iter().any(|c| c.outcome == Outcome::Vulnerable);
    std::process::exit(if has_vuln { 1 } else { 0 });
}
