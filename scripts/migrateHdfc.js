import {readFile} from 'node:fs/promises'
import {Client} from 'pg'
import dotenv from 'dotenv'

dotenv.config({path: '.env.local'})

if (process.env.NEON_BRANCH !== 'dev') {
  throw new Error('Refusing to apply HDFC migrations unless NEON_BRANCH is dev')
}

const connectionString = process.env.DATABASE_URL_UNPOOLED
if (!connectionString) throw new Error('DATABASE_URL_UNPOOLED is not configured')

const version = '001_hdfc_orders'
const migration = await readFile(
  new URL('../db/migrations/001_hdfc_orders.sql', import.meta.url),
  'utf8'
)
const client = new Client({connectionString})

try {
  await client.connect()
  await client.query('BEGIN')
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version varchar(120) PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)
  const {rows} = await client.query(
    'SELECT version FROM schema_migrations WHERE version = $1',
    [version]
  )
  if (rows.length) {
    await client.query('COMMIT')
    console.log(`Migration already applied: ${version}`)
  } else {
    await client.query(migration)
    await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version])
    await client.query('COMMIT')
    console.log(`Applied migration: ${version}`)
  }
} catch (error) {
  try { await client.query('ROLLBACK') } catch {}
  const code = typeof error?.code === 'string' ? error.code : 'migration_error'
  console.error(`HDFC migration failed (${code})`)
  process.exitCode = 1
} finally {
  await client.end()
}