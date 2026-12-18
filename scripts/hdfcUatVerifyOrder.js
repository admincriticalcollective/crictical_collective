import dotenv from 'dotenv'
import {Pool} from 'pg'

dotenv.config({path: '.env.local'})

const orderId = process.argv[2]
if (!/^CC[A-F0-9]{18}$/.test(orderId || '')) {
  console.log(JSON.stringify({ok: false, error: 'invalid_order_id'}))
  process.exitCode = 1
} else {
  const pool = new Pool({connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10000})
  try {
    const order = await pool.query(`
      SELECT status, provider_status, amount::text AS amount, currency,
             paid_at, access_until, access_applied_at, created_at, updated_at
      FROM hdfc_orders
      WHERE order_id = $1
    `, [orderId])
    const active = await pool.query(`
      SELECT count(*)::int AS count
      FROM hdfc_entitlements
      WHERE premium_until > now()
    `)
    console.log(JSON.stringify({
      ok: true,
      orderFound: order.rows.length === 1,
      order: order.rows[0] || null,
      activeEntitlementCount: active.rows[0].count,
    }))
  } catch (error) {
    console.log(JSON.stringify({ok: false, error: error?.code || 'verification_failed'}))
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
