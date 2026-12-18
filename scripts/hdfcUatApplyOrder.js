import dotenv from 'dotenv'
import {createHdfcRuntime} from '../lib/hdfcRuntime.js'

dotenv.config({path: '.env.local'})

const orderId = process.argv[2]
if (!/^CC[A-F0-9]{18}$/.test(orderId || '')) {
  console.log(JSON.stringify({ok: false, error: 'invalid_order_id'}))
  process.exitCode = 1
} else {
  try {
    const {orders} = createHdfcRuntime()
    const result = await orders.confirmOrder({orderId})
    console.log(JSON.stringify({
      ok: true,
      status: result.status,
      premiumUntilSet: Boolean(result.premiumUntil),
    }))
  } catch (error) {
    console.log(JSON.stringify({ok: false, error: error?.code || 'confirmation_failed'}))
    process.exitCode = 1
  }
}
