import dotenv from 'dotenv'
import {Pool} from 'pg'

dotenv.config({path: '.env.local'})

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 10000,
})

try {
  const candidates = await pool.query(`
    SELECT order_id, status, provider_status, amount::text AS amount, currency, created_at
    FROM hdfc_orders
    WHERE status IN ('creating', 'new', 'pending')
      AND paid_at IS NULL
      AND access_applied_at IS NULL
      AND amount = 1
      AND currency = 'INR'
    ORDER BY created_at ASC
  `)

  if (!candidates.rows.length) {
    console.log(JSON.stringify({cleared: false, openOrderCount: 0}))
  } else {
    const qualifying = await pool.query(`
      UPDATE hdfc_orders
      SET status = 'failed',
          provider_status = 'expired_for_uat_retry',
          updated_at = now()
      WHERE status IN ('creating', 'new', 'pending')
        AND paid_at IS NULL
        AND access_applied_at IS NULL
        AND amount = 1
        AND currency = 'INR'
      RETURNING order_id
    `)

    console.log(JSON.stringify({
      cleared: true,
      clearedCount: qualifying.rowCount,
      openOrderCountBefore: candidates.rows.length,
    }))
  }
} catch (error) {
  console.log(JSON.stringify({cleared: false, errorCode: error?.code || 'cleanup_error'}))
  process.exitCode = 1
} finally {
  await pool.end()
}
