import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import { config } from './env.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
  query_timeout: 15000,
  idle_in_transaction_session_timeout: 30000,
  application_name: 'ubii-lending-backend',
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err);
});

export const supabase = createClient(config.supabase.url, config.supabase.anonKey);

// Cliente administrativo para operaciones de Storage (Signed URLs de KYC)
export const supabaseAdmin = config.supabase.serviceRoleKey
  ? createClient(
      config.supabase.storageUrl || config.supabase.publicUrl || config.supabase.url,
      config.supabase.serviceRoleKey,
      { auth: { persistSession: false, autoRefreshToken: false } }
    )
  : null;

export async function query<T extends pg.QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<pg.QueryResult<T>> {
  const start = Date.now();
  const res = await pool.query<T>(text, params);
  const duration = Date.now() - start;
  if (config.nodeEnv === 'development') {
    // console.log('executed query', { text: text.slice(0, 80), duration, rows: res.rowCount });
  }
  return res;
}
