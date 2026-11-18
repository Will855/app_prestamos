// test_payments_and_frappe_workflow.mjs
import pg from './backend/node_modules/pg/lib/index.js';
import { createClient } from './backend/node_modules/@supabase/supabase-js/dist/index.mjs';

const { Pool } = pg;
const BACKEND_URL = 'http://localhost:4000/api';
const SUPABASE_URL = 'http://127.0.0.1:54321';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

const pool = new Pool({
  connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
});

const anonSupabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

async function runTestBattery() {
  console.log('================================================================');
  console.log('🧪 BATERÍA DE PRUEBAS: AGENTE 2 - PAYMENTS, DATABASE & FRAPPE');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;

  function assert(condition, message) {
    total++;
    if (condition) {
      console.log(`  ✅ [PASS] ${message}`);
      passed++;
    } else {
      console.error(`  ❌ [FAIL] ${message}`);
      throw new Error(`Test assertion failed: ${message}`);
    }
  }

  try {
    // --------------------------------------------------------------------------
    // 1. VERIFICAR COLUMNA frappe_loan_id EN ubii_loans
    // --------------------------------------------------------------------------
    console.log('--- 1. VERIFICACIÓN DE ESQUEMA EN POSTGRESQL ---');
    const colCheck = await pool.query(
      `SELECT column_name, data_type 
       FROM information_schema.columns 
       WHERE table_schema = 'public' AND table_name = 'ubii_loans' AND column_name = 'frappe_loan_id'`
    );
    assert(colCheck.rowCount === 1, 'Columna "frappe_loan_id" existe en public.ubii_loans (VARCHAR 100)');

    const instConstraint = await pool.query(
      `SELECT check_clause 
       FROM information_schema.check_constraints 
       WHERE constraint_name = 'ubii_installments_status_check'`
    );
    assert(
      instConstraint.rows[0]?.check_clause.includes('pending_review'),
      'Constraint ubii_installments_status_check incluye "pending_review"'
    );

    const payConstraint = await pool.query(
      `SELECT check_clause 
       FROM information_schema.check_constraints 
       WHERE constraint_name = 'ubii_payments_status_check'`
    );
    assert(
      payConstraint.rows[0]?.check_clause.includes('pending_review'),
      'Constraint ubii_payments_status_check incluye "pending_review"'
    );

    // --------------------------------------------------------------------------
    // 2. SEGURIDAD: VERIFICAR REVOKE EXECUTE A ROLES ANON/AUTHENTICATED
    // --------------------------------------------------------------------------
    console.log('\n--- 2. VERIFICACIÓN DE SEGURIDAD (REVOKE EXECUTE) ---');
    
    // 2.1 Intento de auto-liquidación directa desde anon client -> Debe ser denegado
    const dummyUuid = '00000000-0000-0000-0000-000000000001';
    const { error: anonError1 } = await anonSupabase.rpc('pay_ubii_installment', {
      p_loan_id: dummyUuid,
      p_installment_id: dummyUuid,
      p_payment_method: 'pago_movil',
      p_reference_number: 'HACK-12345',
      p_bank_origin: 'Banesco',
    });
    assert(
      anonError1 && (anonError1.code === '42501' || anonError1.message.includes('permission denied')),
      `Bloqueo exitoso de pay_ubii_installment para anon (Código: ${anonError1?.code || anonError1?.message})`
    );

    const { error: anonError2 } = await anonSupabase.rpc('approve_ubii_payment', {
      p_payment_id: dummyUuid,
    });
    assert(
      anonError2 && (anonError2.code === '42501' || anonError2.message.includes('permission denied')),
      `Bloqueo exitoso de approve_ubii_payment para anon (Código: ${anonError2?.code || anonError2?.message})`
    );

    // --------------------------------------------------------------------------
    // 3. CREACIÓN Y SINCRONIZACIÓN DE PRÉSTAMO CON FRAPPE LENDING
    // --------------------------------------------------------------------------
    console.log('\n--- 3. CREACIÓN DE PRÉSTAMO Y SINCRONIZACIÓN CON FRAPPE LENDING ---');

    // Crear un perfil de prueba verificado
    const testEmail = `test_agent2_${Date.now()}@ubii.dev`;
    const testCedula = `${Math.floor(10000000 + Math.random() * 89999999)}`;
    const testPhone = `0414${Math.floor(1000000 + Math.random() * 8999999)}`;

    const profileRes = await pool.query(
      `INSERT INTO public.ubii_profiles (
        cedula_type, cedula_number, first_name, last_name,
        phone, email, occupation, monthly_income, kyc_status
      ) VALUES ('V', $1, 'Pedro', 'Perez', $2, $3, 'Comerciante', 600, 'approved')
      RETURNING id`,
      [testCedula, testPhone, testEmail]
    );
    const profileId = profileRes.rows[0].id;

    // Crear su línea de crédito inicial
    await pool.query(
      `INSERT INTO public.ubii_credit_lines (
        profile_id, tier, total_limit, available_limit, active_loan_amount, credit_score, payment_streak, payments_to_next_tier
      ) VALUES ($1, 'bronce', 50.00, 50.00, 0.00, 350, 0, 3)`,
      [profileId]
    );

    // Solicitar micropréstamo de $40 USD vía backend endpoint POST /api/loans/request
    const loanReqRes = await fetch(`${BACKEND_URL}/loans/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileId,
        amount: 40.00,
        termWeeks: 4,
        disbursementMethod: 'pago_movil',
        disbursementBank: '0102',
      }),
    });
    const loanData = await loanReqRes.json();
    assert(loanData.success === true, 'Desembolso de préstamo vía POST /api/loans/request exitoso');
    assert(loanData.data.loanNumber.startsWith('UBI-'), `Préstamo asignado con correlativo: ${loanData.data.loanNumber}`);
    assert(
      loanData.data.frappeLoanId && loanData.data.frappeLoanId.startsWith('ACC-LOAN-'),
      `Préstamo sincronizado en tiempo real con Frappe Lending: ${loanData.data.frappeLoanId}`
    );

    const loanId = loanData.data.loanId;
    const frappeLoanId = loanData.data.frappeLoanId;

    // Verificar en PostgreSQL que ubii_loans guardó el frappe_loan_id
    const dbLoan = (await pool.query('SELECT frappe_loan_id, status FROM public.ubii_loans WHERE id = $1', [loanId])).rows[0];
    assert(dbLoan.frappe_loan_id === frappeLoanId, `Persistencia en PostgreSQL: frappe_loan_id = ${dbLoan.frappe_loan_id}`);
    assert(dbLoan.status === 'active', 'Estado del préstamo = active');

    // Obtener cuotas generadas
    const instRows = (await pool.query(
      'SELECT id, installment_number, amount, status FROM public.ubii_installments WHERE loan_id = $1 ORDER BY installment_number ASC',
      [loanId]
    )).rows;
    assert(instRows.length === 4, 'Se crearon exactamente 4 cuotas en public.ubii_installments');

    // --------------------------------------------------------------------------
    // 4. FLUJO DE PAGO: REPORTE POR EL CLIENTE (POST /api/payments/report)
    // --------------------------------------------------------------------------
    console.log('\n--- 4. CLIENTE REPORTA PAGO DE CUOTA (POST /api/payments/report) ---');

    const installment1 = instRows[0];
    const refNum1 = `PM-${Math.floor(10000000 + Math.random() * 89999999)}`;

    const reportRes = await fetch(`${BACKEND_URL}/payments/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loanId,
        installmentId: installment1.id,
        referenceNumber: refNum1,
        bankOrigin: 'Banesco',
        amount: installment1.amount,
        paymentMethod: 'pago_movil',
      }),
    });
    const reportData = await reportRes.json();
    assert(reportData.success === true, 'Reporte de pago procesado exitosamente por la API');
    assert(reportData.data.status === 'pending_review', 'Estado devuelto = pending_review');

    const paymentId1 = reportData.data.paymentId;

    // Verificar en DB que la cuota está en 'pending_review'
    const inst1Db = (await pool.query('SELECT status FROM public.ubii_installments WHERE id = $1', [installment1.id])).rows[0];
    assert(inst1Db.status === 'pending_review', 'Cuota en ubii_installments actualizada a status = "pending_review"');

    // ANTI-FRAUDE: Verificar que límites, score y racha NO se han modificado aún
    const creditLineBefore = (await pool.query('SELECT credit_score, payment_streak, available_limit FROM public.ubii_credit_lines WHERE profile_id = $1', [profileId])).rows[0];
    assert(creditLineBefore.credit_score === 350, 'Protección Anti-Fraude: Credit Score sigue intacto en 350 pts');
    assert(creditLineBefore.payment_streak === 0, 'Protección Anti-Fraude: Racha de pagos sigue intacta en 0');
    assert(Number(creditLineBefore.available_limit) === 10.00, 'Protección Anti-Fraude: Límite disponible no fue liberado prematuramente ($10.00)');

    // Probar Anti-Replay: intentar reportar la misma referencia o cuota de nuevo -> Debe fallar
    const dupRes = await fetch(`${BACKEND_URL}/payments/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loanId,
        installmentId: installment1.id,
        referenceNumber: refNum1,
        bankOrigin: 'Banesco',
      }),
    });
    assert(dupRes.status === 400, 'Anti-Replay: Intento de reportar cuota en pending_review o referencia duplicada rechazado con HTTP 400');

    // --------------------------------------------------------------------------
    // 5. MESA DE CONTROL / BACKOFFICE CONCILIA Y APRUEBA (POST /api/admin/payments/approve)
    // --------------------------------------------------------------------------
    console.log('\n--- 5. MESA DE CONTROL CONCILIA Y APRUEBA PAGO ---');

    // Verificar que aparece en la lista de pendientes de conciliación
    const pendingListRes = await fetch(`${BACKEND_URL}/admin/payments/pending`);
    const pendingListData = await pendingListRes.json();
    const foundPending = pendingListData.data.find(p => p.payment_id === paymentId1);
    assert(foundPending !== undefined, `Pago ${paymentId1} aparece listado en /api/admin/payments/pending`);

    // Aprobar el pago
    const approveRes = await fetch(`${BACKEND_URL}/admin/payments/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        paymentId: paymentId1,
        reviewerId: '00000000-0000-0000-0000-000000000001',
      }),
    });
    const approveData = await approveRes.json();
    assert(approveData.success === true, 'Aprobación y conciliación del pago confirmada por Mesa de Control');

    // Verificar en DB que la cuota quedó 'paid'
    const inst1After = (await pool.query('SELECT status, amount_paid FROM public.ubii_installments WHERE id = $1', [installment1.id])).rows[0];
    assert(inst1After.status === 'paid', 'Cuota 1 confirmada como status = "paid"');
    assert(Number(inst1After.amount_paid) === 10.00, 'amount_paid de Cuota 1 = $10.00');

    // Verificar en DB que la Cuota 2 pasó a 'due_soon'
    const inst2After = (await pool.query('SELECT status FROM public.ubii_installments WHERE id = $1', [instRows[1].id])).rows[0];
    assert(inst2After.status === 'due_soon', 'Cuota 2 activada a status = "due_soon"');

    // Verificar actualización de gamificación: Score +25 (375 pts), Streak 1
    const creditLineAfter = (await pool.query('SELECT credit_score, payment_streak, available_limit FROM public.ubii_credit_lines WHERE profile_id = $1', [profileId])).rows[0];
    assert(creditLineAfter.credit_score === 375, `Score actualizado a 375 pts (+25 pts) tras aprobación de Mesa de Control`);
    assert(creditLineAfter.payment_streak === 1, `Racha de pagos actualizada a 1 tras aprobación`);
    assert(Number(creditLineAfter.available_limit) === 20.00, `Cupo disponible amortizado y liberado ($20.00)`);

    // Intentar re-aprobar el pago ya conciliado -> Debe ser rechazado
    const reapproveRes = await fetch(`${BACKEND_URL}/admin/payments/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId: paymentId1 }),
    });
    assert(reapproveRes.status === 400, 'Mesa de Control: No permite re-aprobar un pago ya aprobado');

    // --------------------------------------------------------------------------
    // 6. VERIFICAR QUE FRAPPE LENDING RECIBIÓ LA AMORTIZACIÓN CON frappe_loan_id
    // --------------------------------------------------------------------------
    console.log('\n--- 6. VERIFICACIÓN DE AMORTIZACIÓN EN FRAPPE LENDING ---');
    const frappeRepayments = await fetch(
      `http://localhost:8000/api/resource/Loan%20Repayment?filters=[["against_loan","=","${frappeLoanId}"]]`,
      {
        headers: {
          Authorization: 'token cfca46821d16dd1:f2dc93e85da4cc9',
        },
      }
    );
    const frappeRepayData = await frappeRepayments.json();
    assert(
      frappeRepayData.data && frappeRepayData.data.length >= 1,
      `Frappe Lending registró Loan Repayment contra el préstamo exacto ${frappeLoanId}`
    );

    console.log('\n================================================================');
    console.log(`🎉 TODAS LAS PRUEBAS COMPLETADAS CON ÉXITO: ${passed}/${total}`);
    console.log('================================================================\n');

  } catch (err) {
    console.error('\n❌ ERROR EN LA EJECUCIÓN:', err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runTestBattery();
