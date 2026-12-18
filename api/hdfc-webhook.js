import {createHdfcWebhookHandler} from '../lib/hdfcHandlers.js'
import {createHdfcRuntime} from '../lib/hdfcRuntime.js'
import {query} from '../lib/database.js'

export default createHdfcWebhookHandler({
  username: process.env.HDFC_WEBHOOK_USERNAME,
  password: process.env.HDFC_WEBHOOK_PASSWORD,
  confirmOrder: async input => {
    const {orders} = createHdfcRuntime()
    return orders.confirmOrder(input)
  },
  recordEvent: async ({eventId, eventName, orderId}) => {
    await query(
      `INSERT INTO hdfc_webhook_events (event_id, order_id, event_name, processed_at)
       VALUES ($1, $2, $3, now()) ON CONFLICT (event_id) DO NOTHING`,
      [eventId, orderId, eventName]
    )
  },
})