import { attachDatabasePool } from '@vercel/functions'
import { Pool } from 'pg'

let pool

export function getDatabasePool() {
  if (pool) return pool

  const configuredConnectionString = process.env.DATABASE_URL
  if (!configuredConnectionString) throw new Error('DATABASE_URL is not configured')

  const connectionString = configuredConnectionString.replace(
    /([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/gi,
    '$1verify-full',
  )

  pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 5000,
  })

  if (process.env.VERCEL) attachDatabasePool(pool)
  return pool
}

export async function query(text, values) {
  return getDatabasePool().query(text, values)
}

export async function withTransaction(run) {
  const client = await getDatabasePool().connect()
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {}
    throw error
  } finally {
    client.release()
  }
}

export async function closeDatabasePool() {
  if (!pool) return
  const currentPool = pool
  pool = undefined
  await currentPool.end()
}