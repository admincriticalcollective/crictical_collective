import assert from 'node:assert/strict'
import test from 'node:test'
import {createHdfcOrderService, generateHdfcOrderId, mapHdfcStatus, toMinorUnits} from '../lib/hdfcOrders.js'

const requestId = '123e4567-e89b-42d3-a456-426614174000'

function makeOpenOrderService(providerStatus, openOrder = {
  order_id: 'CCOPEN123', status: 'new', payment_url: 'https://smartgateway.hdfcuat.bank.in/orders/CCOPEN123',
  currency: 'INR',
}) {
  const statements = []
  const createdSessions = []
  const now = new Date('2026-11-20T12:00:00Z')
  const service = createHdfcOrderService({
    hdfc: {
      merchantId: 'merchant-test',
      createSession: async input => {
        createdSessions.push(input)
        return {orderId: input.orderId, status: 'NEW', paymentUrl: 'https://smartgateway.hdfcuat.bank.in/orders/new'}
      },
      getOrderStatus: async ({orderId}) => ({
        order_id: orderId, customer_id: 'cc_member', merchant_id: 'merchant-test',
        amount: '365.00', currency: 'INR', status: providerStatus,
      }),
    },
    prices: {INR: '365.00'},
    termDays: 365,
    clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
    clock: () => now,
    query: async (sql, values) => {
      statements.push(sql)
      if (sql.includes('request_id = $2')) return {rows: []}
      if (sql.includes("status IN ('creating', 'new', 'pending')")) return {rows: [openOrder]}
      if (sql.includes('SELECT order_id, memberstack_member_id, hdfc_customer_id')) {
        return {rows: [{
          order_id: openOrder.order_id, memberstack_member_id: 'mem_verified',
          hdfc_customer_id: 'cc_member', amount: '365.00', currency: 'INR',
          term_days: 365, status: openOrder.status,
        }]}
      }
      if (sql.includes('SELECT premium_until')) return {rows: []}
      return {rows: []}
    },
    transaction: async run => run({query: async sql => {
      if (sql.includes('SELECT memberstack_member_id, term_days, paid_at')) {
        return {rows: [{
          memberstack_member_id: 'mem_verified', term_days: 365, paid_at: null,
          access_applied_at: null,
        }]}
      }
      if (sql.includes('SELECT premium_until')) return {rows: [{premium_until: now}]}
      return {rows: []}
    }}),
  })
  return {service, statements, createdSessions}
}

test('checkout uses server-owned price, client ID and return URL', async () => {
  const statements = []
  let sessionInput
  const service = createHdfcOrderService({
    hdfc: {
      createSession: async input => {
        sessionInput = input
        return {orderId: input.orderId, status: 'NEW', paymentUrl: 'https://smartgateway.hdfcuat.bank.in/orders/test'}
      },
    },
    prices: {INR: '365.00'},
    termDays: 365,
    clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
    query: async (sql, values) => {
      statements.push({sql, values})
      if (sql.includes('SELECT order_id, status, payment_url')) return {rows: []}
      if (sql.includes('SELECT premium_until')) return {rows: []}
      return {rows: []}
    },
  })

  const result = await service.beginCheckout({
    memberId: 'mem_verified',
    requestId,
    currency: 'INR',
    email: 'reader@example.test',
    phone: '9876543210',
    clientId: 'attacker-client',
    returnUrl: 'https://attacker.example',
  })

  assert.match(result.orderId, /^CC[A-F0-9]{18}$/)
  assert.equal(sessionInput.orderId, result.orderId)
  assert.equal(sessionInput.amount, '365.00')
  assert.equal(sessionInput.clientId, 'hdfcmaster')
  assert.equal(sessionInput.returnUrl, 'https://publication.example/payment-return')
  assert.equal(sessionInput.customerId, 'cc_' + (await import('node:crypto')).createHash('sha256')
    .update('mem_verified').digest('hex').slice(0, 24))
  assert.equal(statements.some(({sql}) => sql.includes("SET status = 'new'")), true)
})

test('checkout rechecks an open order and reuses its payment URL while pending', async () => {
  const {service, createdSessions} = makeOpenOrderService('NEW')
  const result = await service.beginCheckout({
    memberId: 'mem_verified', requestId, currency: 'INR',
  })

  assert.deepEqual(result, {
    orderId: 'CCOPEN123',
    paymentUrl: 'https://smartgateway.hdfcuat.bank.in/orders/CCOPEN123',
  })
  assert.equal(createdSessions.length, 0)
})

test('checkout starts a new order after HDFC confirms the open order failed', async () => {
  const {service, createdSessions} = makeOpenOrderService('AUTHENTICATION_FAILED')
  const result = await service.beginCheckout({
    memberId: 'mem_verified', requestId, currency: 'INR',
  })

  assert.equal(result.orderId.startsWith('CC'), true)
  assert.notEqual(result.orderId, 'CCOPEN123')
  assert.equal(createdSessions.length, 1)
})

test('checkout confirms a charged open order and does not create another session', async () => {
  const {service, createdSessions} = makeOpenOrderService('CHARGED')

  await assert.rejects(
    service.beginCheckout({memberId: 'mem_verified', requestId, currency: 'INR'}),
    error => error.code === 'payment_already_completed' && error.status === 409
  )
  assert.equal(createdSessions.length, 0)
})

test('HDFC status mapping grants only CHARGED', () => {
  assert.equal(mapHdfcStatus('CHARGED'), 'charged')
  assert.equal(mapHdfcStatus('AUTHENTICATION_FAILED'), 'failed')
  assert.equal(mapHdfcStatus('AUTHORIZING'), 'pending')
  assert.equal(mapHdfcStatus('UNKNOWN_PROVIDER_STATE'), 'pending')
  assert.equal(mapHdfcStatus('AUTO_REFUNDED'), 'refunded')
})

test('full refund recomputes expiry from the remaining charged orders', async () => {
  const now = new Date('2026-11-20T12:00:00Z')
  const paidAt = new Date(now.getTime() - 100 * 24 * 60 * 60 * 1000)
  const sql = []
  const service = createHdfcOrderService({
    hdfc: {
      merchantId: 'merchant-test',
      getOrderStatus: async () => ({
        order_id: 'CCREFUNDED', customer_id: 'cc_member', merchant_id: 'merchant-test',
        amount: '365.00', currency: 'INR', status: 'CHARGED', refunded: true,
      }),
    },
    prices: {INR: '365.00'},
    termDays: 365,
    clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
    clock: () => now,
    query: async () => ({rows: [{
      order_id: 'CCREFUNDED', memberstack_member_id: 'mem_test', hdfc_customer_id: 'cc_member',
      amount: '365.00', currency: 'INR', term_days: 365, status: 'charged',
    }]}),
    transaction: async run => run({query: async (statement, values) => {
      sql.push(statement)
      if (statement.includes('SELECT memberstack_member_id FROM hdfc_orders')) {
        return {rows: [{memberstack_member_id: 'mem_test'}]}
      }
      if (statement.includes('SELECT order_id, term_days, paid_at')) {
        return {rows: [{order_id: 'CCOTHER', term_days: 365, paid_at: paidAt}]}
      }
      return {rows: []}
    }}),
  })

  const result = await service.confirmOrder({orderId: 'CCREFUNDED', memberId: 'mem_test'})
  assert.equal(result.status, 'refunded')
  assert.equal(result.premiumUntil.toISOString(), new Date(paidAt.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString())
  assert.ok(sql.some(statement => statement.includes("SET status = 'refunded'")))
})

test('a CHARGED order grants its configured term once across repeated confirmations', async () => {
  const now = new Date('2026-11-20T12:00:00Z')
  let applied = false
  let premiumUntil = now
  let grantUpdates = 0
  const service = createHdfcOrderService({
    hdfc: {
      merchantId: 'merchant-test',
      getOrderStatus: async () => ({
        order_id: 'CCPAID123', customer_id: 'cc_member', merchant_id: 'merchant-test',
        amount: '365.00', currency: 'INR', status: 'CHARGED', refunded: false,
      }),
    },
    prices: {INR: '365.00'},
    termDays: 365,
    clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
    clock: () => now,
    query: async () => ({rows: [{
      order_id: 'CCPAID123', memberstack_member_id: 'mem_test', hdfc_customer_id: 'cc_member',
      amount: '365.00', currency: 'INR', term_days: 365, status: 'new',
    }]}),
    transaction: async run => run({query: async statement => {
      if (statement.includes('SELECT memberstack_member_id, term_days, paid_at')) {
        return {rows: [{
          memberstack_member_id: 'mem_test', term_days: 365, paid_at: now,
          access_applied_at: applied ? now : null,
        }]}
      }
      if (statement.includes('SELECT premium_until')) return {rows: [{premium_until: premiumUntil}]}
      if (statement.includes('UPDATE hdfc_entitlements SET premium_until')) {
        premiumUntil = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)
        grantUpdates += 1
      }
      if (statement.includes('SET status = \'charged\'')) applied = true
      return {rows: []}
    }}),
  })

  const first = await service.confirmOrder({orderId: 'CCPAID123', memberId: 'mem_test'})
  const second = await service.confirmOrder({orderId: 'CCPAID123', memberId: 'mem_test'})
  assert.equal(first.status, 'charged')
  assert.equal(second.status, 'charged')
  assert.equal(first.premiumUntil.toISOString(), second.premiumUntil.toISOString())
  assert.equal(grantUpdates, 1)
})

test('amount parser compares exact minor units and rejects invalid precision', () => {
  assert.equal(toMinorUnits('365'), 36500)
  assert.equal(toMinorUnits('365.00'), 36500)
  assert.equal(toMinorUnits('365.001'), null)
  assert.equal(toMinorUnits('0'), null)
})

test('generated HDFC order ID conforms to documented shape', () => {
  const orderId = generateHdfcOrderId(size => Buffer.alloc(size, 0xab))
  assert.equal(orderId, 'CCABABABABABABABABAB')
  assert.ok(orderId.length < 21)
  assert.match(orderId, /^[A-Za-z0-9]+$/)
})

test('scheduled reconciliation checks old orders and counts confirmed failures', async () => {
  const providerOrderIds = []
  const service = createHdfcOrderService({
    hdfc: {
      merchantId: 'merchant-test',
      getOrderStatus: async ({orderId}) => {
        providerOrderIds.push(orderId)
        return {
          order_id: orderId, customer_id: 'cc_member', merchant_id: 'merchant-test',
          amount: '365.00', currency: 'INR', status: 'AUTHORIZATION_FAILED',
        }
      },
    },
    prices: {INR: '365.00'},
    termDays: 365,
    clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
    query: async sql => {
      if (sql.includes('SELECT order_id FROM hdfc_orders')) {
        return {rows: [{order_id: 'CCSCHEDULED123'}]}
      }
      if (sql.includes('SELECT order_id, memberstack_member_id, hdfc_customer_id')) {
        return {rows: [{
          order_id: 'CCSCHEDULED123', memberstack_member_id: 'mem_verified',
          hdfc_customer_id: 'cc_member', amount: '365.00', currency: 'INR', term_days: 365,
        }]}
      }
      return {rows: []}
    },
  })

  const result = await service.reconcileOpenOrders()
  assert.deepEqual(result, {checked: 1, charged: 0, failed: 1, pending: 0, errors: 0})
  assert.deepEqual(providerOrderIds, ['CCSCHEDULED123'])
})