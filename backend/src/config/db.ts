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
});

pool.on('connect', (client) => {
  client.query("SET idle_in_transaction_session_timeout = '30s'").catch((err) => {
    console.error('Failed to configure idle_in_transaction_session_timeout on client:', err);
  });
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err);
});

export const supabase = createClient(config.supabase.url, config.supabase.anonKey);
export const supabaseAdmin = config.supabase.serviceRoleKey
  ? createClient(config.supabase.url, config.supabase.serviceRoleKey)
  : supabase;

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
