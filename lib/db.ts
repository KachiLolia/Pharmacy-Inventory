import { Pool, types } from 'pg'
import type { QueryResult, QueryResultRow } from 'pg'
import * as dotenv from 'dotenv'
import dns from 'dns'

dotenv.config({ path: '.env.local' })

// Parse PostgreSQL NUMERIC/DECIMAL (1700) and BIGINT (20) as JS numbers
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)))
types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)))

try {
  dns.setDefaultResultOrder('ipv4first')
} catch {}

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL

declare global {
  // eslint-disable-next-line no-var
  var __neon_pg_pool: Pool | undefined
}

export const pool =
  global.__neon_pg_pool ||
  new Pool({
    connectionString: connectionString || undefined,
    ssl: connectionString ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000
  })

if (process.env.NODE_ENV !== 'production') {
  global.__neon_pg_pool = pool
}

export async function query<T extends QueryResultRow = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured')
  }
  return pool.query<T>(text, params)
}
