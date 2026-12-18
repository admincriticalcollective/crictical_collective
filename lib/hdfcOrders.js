import {createHash, randomBytes} from 'node:crypto'
import {query as databaseQuery, withTransaction as databaseTransaction} from './database.js'
import {HdfcError} from './hdfc.js'

const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DAY_MS = 24 * 60 * 60 * 1000

export function generateHdfcOrderId(random = randomBytes) {
  return `CC${random(9).toString('hex').toUpperCase()}`
}

export function toMinorUnits(value) {
  const text = typeof value === 'number' ? String(value) : value
  if (typeof text !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(text)) return null
  const [whole, fraction = ''] = text.split('.')
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null
}

export function mapHdfcStatus(status) {
  if (status === 'CHARGED') return 'charged'
  if (['AUTHENTICATION_FAILED', 'AUTHORIZATION_FAILED', 'JUSPAY_DECLINED'].includes(status)) {
    return 'failed'
  }
  if (status === 'AUTO_REFUNDED') return 'refunded'
  return 'pending'
}

export function createHdfcOrderService({
  hdfc,
  prices,
  termDays,
  clientId,
  returnUrl,
  renewalWindowDays = 30,
  query = databaseQuery,
  transaction = databaseTransaction,
  clock = () => new Date(),
}) {
  if (!Number.isSafeInteger(termDays) || termDays < 1 ||
      !Number.isSafeInteger(renewalWindowDays) || renewalWindowDays < 0) {
    throw new HdfcError('hdfc_not_configured')
  }

  async function reconcileOpenOrder(order, memberId, currency) {
    const result = await confirmOrder({orderId: order.order_id, memberId})
    if (result.status === 'charged') throw new HdfcError('payment_already_completed', 409)
    if (result.status === 'failed' || result.status === 'refunded') return null
    if (order.payment_url && order.currency === currency) {
      return {orderId: order.order_id, paymentUrl: order.payment_url}
    }
    throw new HdfcError('checkout_in_progress', 409)
  }

  async function beginCheckout({memberId, requestId, currency, email, phone}) {
    if (typeof memberId !== 'string' || !/^mem_[A-Za-z0-9_-]{1,46}$/.test(memberId) ||
        typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId) ||
        !['INR', 'USD'].includes(currency)) {
      throw new HdfcError('invalid_hdfc_order', 400)
    }
    const amount = prices?.[currency]
    if (toMinorUnits(amount) === null) throw new HdfcError('hdfc_not_configured')

    const {rows: previous} = await query(
      `SELECT order_id, status, payment_url, currency
       FROM hdfc_orders
       WHERE memberstack_member_id = $1 AND request_id = $2`,
      [memberId, requestId]
    )
    if (previous[0]) {
      if (['creating', 'new', 'pending'].includes(previous[0].status)) {
        const resumed = await reconcileOpenOrder(previous[0], memberId, currency)
        if (resumed) return resumed
      }
      if (previous[0].status === 'charged') {
        const result = await confirmOrder({orderId: previous[0].order_id, memberId})
        if (result.status === 'charged') throw new HdfcError('payment_already_completed', 409)
      }
      throw new HdfcError('checkout_request_finished', 409)
    }

    const {rows: openOrders} = await query(
      `SELECT order_id, status, payment_url, currency
       FROM hdfc_orders
       WHERE memberstack_member_id = $1 AND status IN ('creating', 'new', 'pending')
       ORDER BY created_at DESC LIMIT 1`,
      [memberId]
    )
    if (openOrders[0]) {
      const resumed = await reconcileOpenOrder(openOrders[0], memberId, currency)
      if (resumed) return resumed
    }

    const {rows: currentEntitlement} = await query(
      'SELECT premium_until FROM hdfc_entitlements WHERE memberstack_member_id = $1',
      [memberId]
    )
    const premiumUntil = currentEntitlement[0]?.premium_until
    if (premiumUntil && new Date(premiumUntil).getTime() > clock().getTime() + renewalWindowDays * DAY_MS) {
      throw new HdfcError('renewal_not_open', 409)
    }

    const customerId = `cc_${createHash('sha256').update(memberId).digest('hex').slice(0, 24)}`
    const orderId = generateHdfcOrderId()
    try {
      await query(
        `INSERT INTO hdfc_orders
           (order_id, request_id, memberstack_member_id, hdfc_customer_id, amount, currency, status, term_days)
         VALUES ($1, $2, $3, $4, $5, $6, 'creating', $7)`,
        [orderId, requestId, memberId, customerId, amount, currency, termDays]
      )
    } catch (error) {
      if (error?.code === '23505') throw new HdfcError('checkout_in_progress', 409)
      throw error
    }

    try {
      const session = await hdfc.createSession({
        orderId,
        amount,
        currency,
        customerId,
        customerEmail: email,
        customerPhone: phone,
        clientId,
        returnUrl,
      })
      await query(
        `UPDATE hdfc_orders
         SET status = 'new', provider_status = $2, payment_url = $3, updated_at = now()
         WHERE order_id = $1`,
        [orderId, session.status, session.paymentUrl]
      )
      return {orderId, paymentUrl: session.paymentUrl}
    } catch (error) {
      await query(
        `UPDATE hdfc_orders
         SET status = 'failed', provider_status = $2, updated_at = now()
         WHERE order_id = $1`,
        [orderId, error?.code ?? 'session_failed']
      )
      throw error
    }
  }

  async function confirmOrder({orderId, memberId}) {
    const conditions = memberId
      ? 'WHERE order_id = $1 AND memberstack_member_id = $2'
      : 'WHERE order_id = $1'
    const values = memberId ? [orderId, memberId] : [orderId]
    const {rows} = await query(
      `SELECT order_id, memberstack_member_id, hdfc_customer_id, amount, currency,
              term_days, status, access_until, access_applied_at
       FROM hdfc_orders ${conditions}`,
      values
    )
    const order = rows[0]
    if (!order) throw new HdfcError('order_not_found', 404)

    const provider = await hdfc.getOrderStatus({
      orderId: order.order_id,
      customerId: order.hdfc_customer_id,
    })
    if (provider.order_id !== order.order_id ||
        (provider.customer_id && provider.customer_id !== order.hdfc_customer_id) ||
        (provider.merchant_id && provider.merchant_id !== hdfc.merchantId) ||
        toMinorUnits(String(provider.amount)) !== toMinorUnits(String(order.amount)) ||
        provider.currency !== order.currency) {
      throw new HdfcError('payment_verification_mismatch', 409)
    }

    const nextStatus = provider.refunded === true || provider.status === 'AUTO_REFUNDED'
      ? 'refunded'
      : mapHdfcStatus(provider.status)

    if (nextStatus === 'refunded') {
      const premiumUntil = await transaction(async client => {
        const {rows: lockedOrders} = await client.query(
          `SELECT memberstack_member_id FROM hdfc_orders
           WHERE order_id = $1 FOR UPDATE`,
          [order.order_id]
        )
        const lockedOrder = lockedOrders[0]
        if (!lockedOrder) throw new HdfcError('order_not_found', 404)
        await client.query(
          `UPDATE hdfc_orders
           SET status = 'refunded', provider_status = $2,
               refunded_at = COALESCE(refunded_at, now()), updated_at = now()
           WHERE order_id = $1`,
          [order.order_id, provider.status]
        )
        const baseline = clock()
        await client.query(
          `INSERT INTO hdfc_entitlements (memberstack_member_id, premium_until)
           VALUES ($1, $2) ON CONFLICT (memberstack_member_id) DO NOTHING`,
          [lockedOrder.memberstack_member_id, baseline]
        )
        await client.query(
          `SELECT premium_until FROM hdfc_entitlements
           WHERE memberstack_member_id = $1 FOR UPDATE`,
          [lockedOrder.memberstack_member_id]
        )
        const {rows: chargedOrders} = await client.query(
          `SELECT order_id, term_days, paid_at FROM hdfc_orders
           WHERE memberstack_member_id = $1 AND status = 'charged' AND paid_at IS NOT NULL
           ORDER BY paid_at ASC, order_id ASC`,
          [lockedOrder.memberstack_member_id]
        )
        let expiry = 0
        for (const chargedOrder of chargedOrders) {
          const paidAt = new Date(chargedOrder.paid_at).getTime()
          const start = Math.max(paidAt, expiry)
          expiry = start + chargedOrder.term_days * DAY_MS
          await client.query(
            `UPDATE hdfc_orders SET access_until = $2, updated_at = now()
             WHERE order_id = $1`,
            [chargedOrder.order_id, new Date(expiry)]
          )
        }
        const result = expiry ? new Date(expiry) : baseline
        await client.query(
          `UPDATE hdfc_entitlements SET premium_until = $2, updated_at = now()
           WHERE memberstack_member_id = $1`,
          [lockedOrder.memberstack_member_id, result]
        )
        return result
      })
      return {status: 'refunded', premiumUntil}
    }

    if (nextStatus === 'charged') {
      const applied = await transaction(async client => {
        const {rows: lockedOrders} = await client.query(
          `SELECT memberstack_member_id, term_days, paid_at, access_applied_at
           FROM hdfc_orders WHERE order_id = $1 FOR UPDATE`,
          [order.order_id]
        )
        const lockedOrder = lockedOrders[0]
        if (lockedOrder.access_applied_at) {
          const {rows: entitlementRows} = await client.query(
            'SELECT premium_until FROM hdfc_entitlements WHERE memberstack_member_id = $1',
            [lockedOrder.memberstack_member_id]
          )
          return entitlementRows[0]?.premium_until
        }

        const paidAt = lockedOrder.paid_at ?? clock()
        await client.query(
          `INSERT INTO hdfc_entitlements (memberstack_member_id, premium_until)
           VALUES ($1, $2) ON CONFLICT (memberstack_member_id) DO NOTHING`,
          [lockedOrder.memberstack_member_id, paidAt]
        )
        const {rows: entitlementRows} = await client.query(
          `SELECT premium_until FROM hdfc_entitlements
           WHERE memberstack_member_id = $1 FOR UPDATE`,
          [lockedOrder.memberstack_member_id]
        )
        const currentUntil = new Date(entitlementRows[0].premium_until).getTime()
        const start = Math.max(paidAt.getTime(), currentUntil)
        const nextUntil = new Date(start + lockedOrder.term_days * DAY_MS)
        await client.query(
          `UPDATE hdfc_entitlements SET premium_until = $2, updated_at = now()
           WHERE memberstack_member_id = $1`,
          [lockedOrder.memberstack_member_id, nextUntil]
        )
        await client.query(
          `UPDATE hdfc_orders
           SET status = 'charged', provider_status = $2, paid_at = $3,
               access_until = $4, access_applied_at = now(), updated_at = now()
           WHERE order_id = $1`,
          [order.order_id, provider.status, paidAt, nextUntil]
        )
        return nextUntil
      })
      return {status: 'charged', premiumUntil: applied}
    }

    await query(
      `UPDATE hdfc_orders SET status = $2, provider_status = $3, updated_at = now()
       WHERE order_id = $1 AND status <> 'charged'`,
      [order.order_id, nextStatus, provider.status]
    )
    return {status: nextStatus}
  }

  async function reconcileOpenOrders() {
    const {rows: openOrders} = await query(
      `SELECT order_id FROM hdfc_orders
       WHERE status IN ('new', 'pending')
         AND updated_at < now() - interval '1 minute'
       ORDER BY updated_at ASC LIMIT 10`
    )
    const results = await Promise.all(openOrders.map(async order => {
      try {
        const result = await confirmOrder({orderId: order.order_id})
        return result.status
      } catch {
        return 'error'
      }
    }))
    return {
      checked: results.length,
      charged: results.filter(status => status === 'charged').length,
      failed: results.filter(status => status === 'failed' || status === 'refunded').length,
      pending: results.filter(status => status === 'pending').length,
      errors: results.filter(status => status === 'error').length,
    }
  }

  return {beginCheckout, confirmOrder, reconcileOpenOrders}
}