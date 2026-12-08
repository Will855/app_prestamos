// test_p2p_and_gamification.mjs
import pg from './backend/node_modules/pg/lib/index.js';

const { Pool } = pg;
const BACKEND_URL = 'http://localhost:4000/api';
const pool = new Pool({
  connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
});

async function runTests() {
  console.log('====================================================');
  console.log('🚀 INICIANDO BATERÍA DE PRUEBAS DE INGENIERÍA INVERSA:');
  console.log('   P2P TRANSFERS, WALLET ATOMICITY & GAMIFICATION');
  console.log('====================================================\n');

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition, message) {
    totalTests++;
    if (condition) {
      console.log(`  ✅ [PASS] ${message}`);
      passedTests++;
    } else {
      console.error(`  ❌ [FAIL] ${message}`);
      throw new Error(`Test assertion failed: ${message}`);
    }
  }

  try {
    // --------------------------------------------------------------------------
    // 1. REVERSE ENGINEERING: RECIPIENT SEARCH / LOOKUP
    // --------------------------------------------------------------------------
    console.log('--- 1. PRUEBA DE BÚSQUEDA DE DESTINATARIOS P2P ---');

    // 1.1 Por Cédula con prefijo V-
    const res1 = await fetch(`${BACKEND_URL}/p2p/lookup-recipient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'V-28123456' }),
    });
    const data1 = await res1.json();
    assert(data1.success && data1.recipient.cedula === 'V-28123456', 'Búsqueda por Cédula con formato V-28123456 resuelve a Carlos Mendoza');

    // 1.2 Por Cédula sin prefijo (solo números)
    const res2 = await fetch(`${BACKEND_URL}/p2p/lookup-recipient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '29543210' }),
    });
    const data2 = await res2.json();
    assert(data2.success && data2.recipient.fullName === 'Maria Gomez', 'Búsqueda por Cédula numérica 29543210 resuelve a Maria Gomez');

    // 1.3 Por Teléfono
    const res3 = await fetch(`${BACKEND_URL}/p2p/lookup-recipient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '04121234567' }),
    });
    const data3 = await res3.json();
    assert(data3.success && data3.recipient.phone === '04121234567', 'Búsqueda por Teléfono 04121234567 resuelve a Carlos Mendoza');

    // 1.4 Por Correo
    const res4 = await fetch(`${BACKEND_URL}/p2p/lookup-recipient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'maria.gomez@ubii.dev' }),
    });
    const data4 = await res4.json();
    assert(data4.success && data4.recipient.email === 'maria.gomez@ubii.dev', 'Búsqueda por Correo maria.gomez@ubii.dev resuelve exactamente');

    // 1.5 Destinatario Inexistente (esperado 404)
    const res5 = await fetch(`${BACKEND_URL}/p2p/lookup-recipient`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'V-99999999' }),
    });
    assert(res5.status === 404, 'Búsqueda de Cédula inexistente retorna 404 Not Found');

    console.log('');

    // --------------------------------------------------------------------------
    // 2. REVERSE ENGINEERING: TRANSFERENCIA ATÓMICA & IDEMPOTENCIA
    // --------------------------------------------------------------------------
    console.log('--- 2. PRUEBA DE TRANSFERENCIAS ATÓMICAS & CANDADOS ACID ---');

    // Cargar usuarios de prueba
    const u1Res = await pool.query("SELECT p.id, cl.available_limit, cl.wallet_balance, cl.tier FROM public.ubii_profiles p JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id WHERE p.cedula_number = '28123456'");
    const u2Res = await pool.query("SELECT p.id, cl.available_limit, cl.wallet_balance, cl.tier FROM public.ubii_profiles p JOIN public.ubii_credit_lines cl ON cl.profile_id = p.id WHERE p.cedula_number = '29543210'");
    const sender = u1Res.rows[0];
    const recipient = u2Res.rows[0];

    // Asegurar saldo de billetera suficiente para la prueba
    await pool.query("UPDATE public.ubii_credit_lines SET wallet_balance = 50.00 WHERE profile_id = $1", [sender.id]);
    await pool.query("UPDATE public.ubii_credit_lines SET wallet_balance = 50.00 WHERE profile_id = $1", [recipient.id]);

    // 2.1 Prevención de Auto-transferencia
    const autoRes = await fetch(`${BACKEND_URL}/p2p/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderProfileId: sender.id,
        recipientProfileId: sender.id,
        amountUSD: 5.0,
      }),
    });
    const autoData = await autoRes.json();
    assert(!autoRes.ok && autoData.error.includes('a ti mismo'), 'Prevención de auto-transferencia rechaza la solicitud');

    // 2.2 Prevención de Sobregiro (transferir más del saldo)
    const overRes = await fetch(`${BACKEND_URL}/p2p/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderProfileId: sender.id,
        recipientProfileId: recipient.id,
        amountUSD: 99.0, // Saldo es 50
      }),
    });
    const overData = await overRes.json();
    assert(!overRes.ok && overData.error.includes('Saldo disponible insuficiente'), 'Prevención de sobregiro rechaza montos mayores al disponible');

    // 2.3 Límites de Tier (Bronce: máximo $100)
    // Otorgamos temporalmente 200 de saldo de billetera para probar el techo del tier
    await pool.query("UPDATE public.ubii_credit_lines SET wallet_balance = 200.00, tier = 'bronce' WHERE profile_id = $1", [sender.id]);
    const tierRes = await fetch(`${BACKEND_URL}/p2p/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderProfileId: sender.id,
        recipientProfileId: recipient.id,
        amountUSD: 105.0, // Excede el tope de $100 de Bronce
      }),
    });
    const tierData = await tierRes.json();
    assert(!tierRes.ok && tierData.error.includes('monto máximo para tu nivel (BRONCE)'), 'Límite de Tier Bronce ($100 max) bloquea operaciones excesivas');

    // Restaurar saldo de billetera
    await pool.query("UPDATE public.ubii_credit_lines SET wallet_balance = 50.00 WHERE profile_id = $1", [sender.id]);

    // 2.4 Transferencia Atómica Válida
    const initialSenderBalance = 50.00;
    const initialRecipientBalance = 50.00;
    const transferAmount = 10.00;
    const idempKey = `test-idemp-${Date.now()}`;

    const txRes = await fetch(`${BACKEND_URL}/p2p/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderProfileId: sender.id,
        recipientProfileId: recipient.id,
        amountUSD: transferAmount,
        note: 'Prueba de ingeniería inversa ACID',
        idempotencyKey: idempKey,
      }),
    });
    const txData = await txRes.json();
    assert(txRes.ok && txData.success, 'Transferencia atómica ejecutada con éxito en el backend');
    assert(txData.transferRef && txData.transferRef.startsWith('TRF-'), `Referencia generada correctamente: ${txData.transferRef}`);
    assert(txData.amountUSD === 10.00 && txData.amountVES > 0, `Monto bimonetario calculado: $${txData.amountUSD} USD = Bs. ${txData.amountVES}`);

    // Verificar en base de datos: balances de billetera de ambas cuentas
    const senderDb = (await pool.query("SELECT wallet_balance FROM public.ubii_credit_lines WHERE profile_id = $1", [sender.id])).rows[0];
    const recipientDb = (await pool.query("SELECT wallet_balance FROM public.ubii_credit_lines WHERE profile_id = $1", [recipient.id])).rows[0];

    assert(Number(senderDb.wallet_balance) === initialSenderBalance - transferAmount, `Débito exacto al emisor: $${senderDb.wallet_balance} (esperado: $40.00)`);
    assert(Number(recipientDb.wallet_balance) === initialRecipientBalance + transferAmount, `Crédito exacto al receptor: $${recipientDb.wallet_balance} (esperado: $60.00)`);

    // Verificar registro en tabla ubii_transfers
    const trfRecord = (await pool.query("SELECT * FROM public.ubii_transfers WHERE idempotency_key = $1", [idempKey])).rows[0];
    assert(trfRecord && Number(trfRecord.amount_usd) === transferAmount, 'Registro persistido en tabla ubii_transfers');

    // 2.5 Prueba de Idempotencia (Reintento de red con la misma idempotency_key)
    const retryRes = await fetch(`${BACKEND_URL}/p2p/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderProfileId: sender.id,
        recipientProfileId: recipient.id,
        amountUSD: transferAmount,
        note: 'Prueba de ingeniería inversa ACID',
        idempotencyKey: idempKey,
      }),
    });
    const retryData = await retryRes.json();
    assert(retryRes.ok && retryData.idempotent === true, 'Reintento con misma idempotencyKey detectado como idéntico (idempotent: true)');
    
    // Verificar que NO se debitó doble
    const senderDbAfterRetry = (await pool.query("SELECT wallet_balance FROM public.ubii_credit_lines WHERE profile_id = $1", [sender.id])).rows[0];
    assert(Number(senderDbAfterRetry.wallet_balance) === initialSenderBalance - transferAmount, 'Idempotencia verificada: Saldo del emisor no sufrió doble débito');

    console.log('');

    // --------------------------------------------------------------------------
    // 3. REVERSE ENGINEERING: GAMIFICACIÓN, CUOTAS & ESCALAFÓN DE TIERS
    // --------------------------------------------------------------------------
    console.log('--- 3. PRUEBA DE GAMIFICACIÓN, SCORE Y MÁQUINA DE ESTADOS CREDITICIA ---');

    // Crear un usuario de prueba fresco para recorrer el escalafón completo
    const testEmail = `gamification_test_${Date.now()}@ubii.dev`;
    const testPhone = `0424${Math.floor(1000000 + Math.random() * 9000000)}`;
    const testCedula = `${Math.floor(10000000 + Math.random() * 80000000)}`;

    // Validación OTP previa requerida por la seguridad bancaria
    await pool.query(
      `INSERT INTO public.ubii_otp_verifications (identifier, otp_code, verified, expires_at)
       VALUES ($1, '123456', true, NOW() + INTERVAL '1 hour')`,
      [testPhone]
    );

    const regRes = await pool.query(
      `SELECT public.register_ubii_user($1, $2, $3, $4, $5, $6, $7) as result`,
      ['00000000-0000-0000-0000-000000000001', 'V', testCedula, 'Tester', 'Gamification', testPhone, testEmail]
    );
    const newProfileId = regRes.rows[0].result.profile.id;

    // Aprobar KYC para activar formalmente la línea de crédito
    await pool.query(
      `SELECT public.approve_ubii_kyc($1) as result`,
      [newProfileId]
    );

    // Verificar Tier Semilla inicial ($50.00 Bronce)
    const initialLine = (await pool.query("SELECT * FROM public.ubii_credit_lines WHERE profile_id = $1", [newProfileId])).rows[0];
    assert(initialLine.tier === 'bronce' && Number(initialLine.total_limit) === 50.00, 'Línea semilla inicial aprobada: Nivel Bronce, Cupo $50.00');
    assert(initialLine.payment_streak === 0 && initialLine.credit_score === 350, 'Racha inicial: 0, Score inicial: 350 pts');

    // Solicitar micro-préstamo de $40 a 4 semanas
    const loanRpc = await pool.query(
      `SELECT public.request_ubii_loan($1, 40.00, 4) as result`,
      [newProfileId]
    );
    const loanId = loanRpc.rows[0].result.loanId;
    assert(loanId !== null, `Préstamo desembolsado exitosamente (Loan ID: ${loanId})`);

    // Obtener las 4 cuotas
    const instRes = await pool.query(
      "SELECT * FROM public.ubii_installments WHERE loan_id = $1 ORDER BY installment_number ASC",
      [loanId]
    );
    const installments = instRes.rows;
    assert(installments.length === 4, 'Se generaron exactamente 4 cuotas semanales de $10.00');

    const makeRef = () => `${Math.floor(100000 + Math.random() * 899999)}`;

    // Pago Cuota 1
    const pay1 = await pool.query(
      `SELECT public.pay_ubii_installment($1, $2, 'pago_movil', $3, 'Banesco') as result`,
      [loanId, installments[0].id, makeRef()]
    );
    const r1 = pay1.rows[0].result;
    console.log('    [LOG DEBUG r1]:', r1);
    assert(r1.success && r1.newStreak === 1 && r1.newScore === 375, 'Cuota 1: Racha incrementada a 1, Score +25 pts (375 pts)');
    assert(r1.levelUp === false, 'Cuota 1: No hay ascenso prematuro (requiere 3 pagos)');

    // Pago Cuota 2
    const pay2 = await pool.query(
      `SELECT public.pay_ubii_installment($1, $2, 'pago_movil', $3, 'Banesco') as result`,
      [loanId, installments[1].id, makeRef()]
    );
    const r2 = pay2.rows[0].result;
    assert(r2.success && r2.newStreak === 2 && r2.newScore === 400, 'Cuota 2: Racha incrementada a 2, Score +25 pts (400 pts)');

    // Pago Cuota 3 -> ASCENSO AUTOMÁTICO A PLATA ($150)
    const pay3 = await pool.query(
      `SELECT public.pay_ubii_installment($1, $2, 'pago_movil', $3, 'Banesco') as result`,
      [loanId, installments[2].id, makeRef()]
    );
    const r3 = pay3.rows[0].result;
    console.log('    [LOG DEBUG r3]:', r3);
    assert(r3.levelUp === true, 'Cuota 3: ¡Trigger de Ascenso Activado (levelUp: true)!');
    assert(r3.newTier === 'plata' && Number(r3.newLimit) === 150.00, `Ascenso a PLATA confirmado: Nuevo cupo total de $${r3.newLimit} USD`);
    assert(r3.paymentsToNextTier === 3, 'Restablecimiento de meta hacia Oro: Faltan 3 pagos');
    assert(Number(r3.newAvailableLimit) > 50, `Nuevo cupo disponible desbloqueado ($${r3.newAvailableLimit})`);

    // Verificar en DB que la tarjeta virtual ahora refleja Plata y $150
    const plataLine = (await pool.query("SELECT * FROM public.ubii_credit_lines WHERE profile_id = $1", [newProfileId])).rows[0];
    assert(plataLine.tier === 'plata' && Number(plataLine.total_limit) === 150.00, 'Persistencia en Base de Datos: Tier = plata, Total Limit = $150.00');

    // Pago Cuota 4 (Liquidar el préstamo)
    const pay4 = await pool.query(
      `SELECT public.pay_ubii_installment($1, $2, 'pago_movil', $3, 'Banesco') as result`,
      [loanId, installments[3].id, makeRef()]
    );
    const r4 = pay4.rows[0].result;
    assert(r4.allPaid === true, 'Cuota 4: Préstamo totalmente liquidado (allPaid: true)');

    // Probar ascenso subsiguiente de Plata -> Oro al alcanzar 6 pagos
    // Simular un segundo préstamo y dos cuotas adicionales
    await pool.query("UPDATE public.ubii_credit_lines SET payment_streak = 5, tier = 'plata', total_limit = 150.00 WHERE profile_id = $1", [newProfileId]);
    const loan2Rpc = await pool.query(`SELECT public.request_ubii_loan($1, 50.00, 2) as result`, [newProfileId]);
    const loan2Id = loan2Rpc.rows[0].result.loanId;
    const inst2 = (await pool.query("SELECT * FROM public.ubii_installments WHERE loan_id = $1 ORDER BY installment_number ASC", [loan2Id])).rows;

    // Pago que alcanza streak 6 -> ASCENSO AUTOMÁTICO A ORO ($400)
    const payOro = await pool.query(
      `SELECT public.pay_ubii_installment($1, $2, 'pago_movil', $3, 'Banesco') as result`,
      [loan2Id, inst2[0].id, makeRef()]
    );
    const rOro = payOro.rows[0].result;
    assert(rOro.levelUp === true && rOro.newTier === 'oro' && Number(rOro.newLimit) === 400.00, 'Ascenso a ORO confirmado (streak 6): Cupo ascendido a $400.00 USD');

    // Probar ascenso a Platino al alcanzar 10 pagos
    await pool.query("UPDATE public.ubii_credit_lines SET payment_streak = 9, tier = 'oro', total_limit = 400.00 WHERE profile_id = $1", [newProfileId]);
    const payPlatino = await pool.query(
      `SELECT public.pay_ubii_installment($1, $2, 'pago_movil', $3, 'Banesco') as result`,
      [loan2Id, inst2[1].id, makeRef()]
    );
    const rPlatino = payPlatino.rows[0].result;
    assert(rPlatino.levelUp === true && rPlatino.newTier === 'platino' && Number(rPlatino.newLimit) === 1000.00, 'Ascenso a PLATINO confirmado (streak 10): Cupo ascendido a $1,000.00 USD');

    console.log('');
    console.log('====================================================');
    console.log(`🎉 TODAS LAS PRUEBAS COMPLETADAS CON ÉXITO: ${passedTests}/${totalTests}`);
    console.log('====================================================');

  } catch (err) {
    console.error('\n❌ ERROR EN LA EJECUCIÓN DE PRUEBAS:', err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runTests();
