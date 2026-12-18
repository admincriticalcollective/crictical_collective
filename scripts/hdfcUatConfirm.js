import dotenv from 'dotenv'
import {createHdfcClient} from '../lib/hdfc.js'
import {parseHdfcConfig} from '../lib/hdfcConfig.js'
import {generateHdfcOrderId} from '../lib/hdfcOrders.js'

dotenv.config({path: '.env.local'})

const config = parseHdfcConfig()
const hdfc = createHdfcClient(config)
const orderId = generateHdfcOrderId()

try {
  const session = await hdfc.createSession({
    orderId,
    amount: '1.00',
    currency: 'INR',
    customerId: 'cc_uat_probe_20261120',
    clientId: config.clientId,
    returnUrl: config.returnUrl,
  })
  console.log(JSON.stringify({
    ok: true,
    orderId: session.orderId,
    status: session.status,
    paymentUrlHost: new URL(session.paymentUrl).hostname,
  }))
} catch (error) {
  console.log(JSON.stringify({
    ok: false,
    code: error?.code || 'hdfc_unavailable',
  }))
  process.exitCode = 1
}

try {
  const status = await hdfc.getOrderStatus({
    orderId,
    customerId: 'cc_uat_probe_20261120',
  })
  console.log(JSON.stringify({
    ok: true,
    orderId: status.order_id,
    status: status.status,
  }))
} catch (error) {
  console.log(JSON.stringify({
    ok: false,
    code: error?.code || 'hdfc_unavailable',
  }))
  process.exitCode = 1
}
