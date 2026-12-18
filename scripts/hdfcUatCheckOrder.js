import dotenv from 'dotenv'
import {Pool} from 'pg'
import {createHdfcClient} from '../lib/hdfc.js'
import {parseHdfcConfig} from '../lib/hdfcConfig.js'
import {toMinorUnits} from '../lib/hdfcOrders.js'

dotenv.config({path: '.env.local'})

const orderId = process.argv[2]
if (!/^CC[A-F0-9]{18}$/.test(orderId || '')) {
  console.log(JSON.stringify({ok: false, error: 'invalid_order_id'}))
  process.exitCode = 1
} else {
  const pool = new Pool({connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 10000})
  try {
    const config = parseHdfcConfig()
    const hdfc = createHdfcClient(config)
    const result = await pool.query(`
      SELECT order_id, hdfc_customer_id, amount::text AS amount, currency,
             status, provider_status, created_at
      FROM hdfc_orders
      WHERE order_id = $1
    `, [orderId])
    const order = result.rows[0]
    if (!order) {
      console.log(JSON.stringify({ok: false, error: 'order_not_found'}))
      process.exitCode = 1
    } else {
      const provider = await hdfc.getOrderStatus({
        orderId: order.order_id,
        customerId: order.hdfc_customer_id,
      })
      console.log(JSON.stringify({
        ok: true,
        orderStatus: order.status,
        providerStatus: provider.status,
        amountMatches: toMinorUnits(provider.amount) === toMinorUnits(order.amount),
        currencyMatches: provider.currency === order.currency,
        orderIdMatches: provider.order_id === order.order_id,
        customerMatches: !provider.customer_id || provider.customer_id === order.hdfc_customer_id,
      }))
    }
  } catch (error) {
    console.log(JSON.stringify({ok: false, error: error?.code || 'status_check_failed'}))
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
