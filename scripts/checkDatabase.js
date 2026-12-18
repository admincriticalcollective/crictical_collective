import dotenv from 'dotenv'
import { closeDatabasePool, query } from '../lib/database.js'

dotenv.config({path: '.env.local'})

try {
  const {rows} = await query(
    'SELECT 1 AS ok, current_database() AS database_name, current_schema() AS schema_name'
  )
  if (rows[0]?.ok !== 1) throw new Error('Unexpected database response')
  console.log(`Neon connection OK: ${rows[0].database_name}/${rows[0].schema_name}`)
} catch (error) {
  const code = typeof error?.code === 'string' ? error.code : 'connection_error'
  console.error(`Neon connection check failed (${code})`)
  process.exitCode = 1
} finally {
  await closeDatabasePool()
}