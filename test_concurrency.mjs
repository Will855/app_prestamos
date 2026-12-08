// test_concurrency.mjs
import pg from './backend/node_modules/pg/lib/index.js';

const { Pool } = pg;
const BACKEND_URL = 'http://localhost:4000/api';
const pool = new Pool({
  connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
});

async function runConcurrencyStress() {
  console.log('====================================================');
  console.log('⚡ PRUEBA DE ESTRÉS Y CONCURRENCIA ACID:');
  console.log('   Transferencias P2P simultáneas y bloqueos deterministas');
  console.log('====================================================\n');

  // Cargar usuarios
  const u1 = (await pool.query("SELECT id FROM public.ubii_profiles WHERE cedula_number = '28123456'")).rows[0];
  const u2 = (await pool.query("SELECT id FROM public.ubii_profiles WHERE cedula_number = '29543210'")).rows[0];

  // Set initial known wallet balances
  const initialBalance1 = 100.00;
  const initialBalance2 = 50.00;
  await pool.query("UPDATE public.ubii_credit_lines SET wallet_balance = $1, total_limit = 150.00, tier = 'plata' WHERE profile_id = $2", [initialBalance1, u1.id]);
  await pool.query("UPDATE public.ubii_credit_lines SET wallet_balance = $1, total_limit = 150.00, tier = 'plata' WHERE profile_id = $2", [initialBalance2, u2.id]);

  console.log(`Estado Inicial: User1 = $${initialBalance1}, User2 = $${initialBalance2}`);
  console.log(`Lanzando 10 transferencias concurrentes cruzadas (User1 <-> User2)...`);

  const promises = [];
  for (let i = 0; i < 10; i++) {
    const isU1ToU2 = i % 2 === 0;
    const sender = isU1ToU2 ? u1.id : u2.id;
    const recipient = isU1ToU2 ? u2.id : u1.id;
    const amount = 5.00;
    const key = `conc-${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`;

    promises.push(
      fetch(`${BACKEND_URL}/p2p/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderProfileId: sender,
          recipientProfileId: recipient,
          amountUSD: amount,
          note: `Concurrencia #${i}`,
          idempotencyKey: key,
        }),
      }).then(r => r.json())
    );
  }

  const results = await Promise.all(promises);

  let successCount = 0;
  let failCount = 0;

  for (const res of results) {
    if (res.success) {
      successCount++;
    } else {
      failCount++;
      console.log('Falló operación:', res.error);
    }
  }

  console.log(`\nResultados: ${successCount} exitosas, ${failCount} fallidas`);

  // Verificar la conservación de la masa monetaria total
  const finalU1 = Number((await pool.query("SELECT wallet_balance FROM public.ubii_credit_lines WHERE profile_id = $1", [u1.id])).rows[0].wallet_balance);
  const finalU2 = Number((await pool.query("SELECT wallet_balance FROM public.ubii_credit_lines WHERE profile_id = $1", [u2.id])).rows[0].wallet_balance);

  const initialTotal = initialBalance1 + initialBalance2;
  const finalTotal = finalU1 + finalU2;

  console.log(`Balances Finales: User1 = $${finalU1.toFixed(2)}, User2 = $${finalU2.toFixed(2)}`);
  console.log(`Masa monetaria total: Inicial = $${initialTotal.toFixed(2)}, Final = $${finalTotal.toFixed(2)}`);

  if (Math.abs(initialTotal - finalTotal) < 0.001 && successCount === 10) {
    console.log('\n✅ [ACID PASS] Conservación perfecta de fondos. Cero condiciones de carrera, cero deadlocks.');
  } else {
    throw new Error('Inconsistencia en la masa monetaria total o fallo de concurrencia.');
  }

  await pool.end();
}

runConcurrencyStress();
