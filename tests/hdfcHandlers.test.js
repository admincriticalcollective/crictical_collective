import assert from 'node:assert/strict'
import test from 'node:test'
import {createHdfcCheckoutHandler, createHdfcConfirmHandler, createHdfcReconcileHandler, createHdfcWebhookHandler} from '../lib/hdfcHandlers.js'

const origin = 'https://publication.example'

function makeResponse() {
  return {
    headers: {},
    statusCode: 200,
    setHeader(name, value) { this.headers[name] = value },
    status(value) { this.statusCode = value; return this },
    json(value) { this.body = value; return this },
    end() { return this },
  }
}

function hdfcAuth(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
}

test('checkout uses verified member identity and exposes only the payment URL and order ID', async () => {
  const res = makeResponse()
  let checkoutInput
  const handler = createHdfcCheckoutHandler({
    allowedOrigins: [origin],
    authenticate: async () => ({id: 'mem_verified', email: 'reader@example.test', phone: '9876543210'}),
    checkout: async input => {
      checkoutInput = input
      return {orderId: 'CCABC123', paymentUrl: 'https://smartgateway.hdfcuat.bank.in/orders/CCABC123'}
    },
  })
  await handler({method: 'POST', headers: {
    origin, authorization: 'Bearer member-token', 'content-type': 'application/json',
  }, body: {currency: 'INR', requestId: '123e4567-e89b-42d3-a456-426614174000'}}, res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(checkoutInput, {
    memberId: 'mem_verified', email: 'reader@example.test', phone: '9876543210',
    currency: 'INR', requestId: '123e4567-e89b-42d3-a456-426614174000',
  })
  assert.deepEqual(res.body, {
    url: 'https://smartgateway.hdfcuat.bank.in/orders/CCABC123', orderId: 'CCABC123',
  })
})

test('checkout rejects a caller-supplied member, amount or return URL', async () => {
  const res = makeResponse()
  const handler = createHdfcCheckoutHandler({
    allowedOrigins: [origin],
    authenticate: async () => ({id: 'mem_verified'}),
    checkout: async () => assert.fail('checkout must not run'),
  })
  await handler({method: 'POST', headers: {
    origin, authorization: 'Bearer member-token', 'content-type': 'application/json',
  }, body: {
    currency: 'INR', requestId: '123e4567-e89b-42d3-a456-426614174000',
    memberId: 'mem_attacker', amount: '1.00', returnUrl: 'https://attacker.example',
  }}, res)
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, {error: 'invalid_checkout_request'})
})

test('checkout rejects missing authentication and disallowed origins', async () => {
  const handler = createHdfcCheckoutHandler({
    allowedOrigins: [origin],
    authenticate: async () => assert.fail('must not authenticate'),
    checkout: async () => assert.fail('must not check out'),
  })
  const unauthorized = makeResponse()
  await handler({method: 'POST', headers: {
    origin, 'content-type': 'application/json',
  }, body: {currency: 'INR', requestId: '123e4567-e89b-42d3-a456-426614174000'}}, unauthorized)
  assert.equal(unauthorized.statusCode, 401)

  const forbidden = makeResponse()
  await handler({method: 'POST', headers: {
    origin: 'https://attacker.example', authorization: 'Bearer member-token',
  }}, forbidden)
  assert.equal(forbidden.statusCode, 403)
})

test('confirmation requires an authenticated member and forwards only order ownership', async () => {
  const res = makeResponse()
  let confirmation
  const handler = createHdfcConfirmHandler({
    allowedOrigins: [origin],
    authenticate: async () => ({id: 'mem_verified'}),
    confirmOrder: async input => {
      confirmation = input
      return {status: 'pending'}
    },
  })
  await handler({method: 'POST', headers: {
    origin, authorization: 'Bearer member-token', 'content-type': 'application/json',
  }, body: {orderId: 'CCABC123'}}, res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(confirmation, {orderId: 'CCABC123', memberId: 'mem_verified'})
  assert.deepEqual(res.body, {status: 'pending'})
})

test('scheduled reconciliation requires its bearer secret and returns aggregate results', async () => {
  let calls = 0
  const handler = createHdfcReconcileHandler({
    secret: () => 'cron-secret',
    reconcile: async () => {
      calls += 1
      return {checked: 1, charged: 1, failed: 0, pending: 0, errors: 0}
    },
  })
  const unauthorized = makeResponse()
  await handler({method: 'GET', headers: {authorization: 'Bearer wrong'}}, unauthorized)
  assert.equal(unauthorized.statusCode, 401)
  assert.equal(calls, 0)

  const authorized = makeResponse()
  await handler({method: 'GET', headers: {authorization: 'Bearer cron-secret'}}, authorized)
  assert.equal(authorized.statusCode, 200)
  assert.deepEqual(authorized.body, {
    ok: true, checked: 1, charged: 1, failed: 0, pending: 0, errors: 0,
  })
  assert.equal(calls, 1)
})

test('webhook verifies Basic Auth and rechecks provider status before recording event', async () => {
  const res = makeResponse()
  const calls = []
  const handler = createHdfcWebhookHandler({
    username: 'hook-user', password: 'hook-password',
    confirmOrder: async input => {
      calls.push(['confirm', input])
      return {status: 'charged'}
    },
    recordEvent: async input => calls.push(['record', input]),
  })
  await handler({method: 'POST', headers: {
    authorization: hdfcAuth('hook-user', 'hook-password'),
    'content-type': 'application/json',
  }, body: {
    id: 'evt-123', event_name: 'ORDER_SUCCEEDED',
    content: {order: {order_id: 'CCABC123', status: 'CHARGED'}},
  }}, res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(calls, [
    ['confirm', {orderId: 'CCABC123'}],
    ['record', {eventId: 'evt-123', eventName: 'ORDER_SUCCEEDED', orderId: 'CCABC123'}],
  ])
  assert.deepEqual(res.body, {received: true, status: 'charged'})
})

test('webhook rejects invalid credentials without touching orders', async () => {
  const res = makeResponse()
  const handler = createHdfcWebhookHandler({
    username: 'hook-user', password: 'hook-password',
    confirmOrder: async () => assert.fail('must not confirm'),
    recordEvent: async () => assert.fail('must not record'),
  })
  await handler({method: 'POST', headers: {
    authorization: hdfcAuth('hook-user', 'wrong-password'),
    'content-type': 'application/json',
  }, body: {id: 'evt-123', event_name: 'ORDER_SUCCEEDED', content: {order: {order_id: 'CCABC123'}}}}, res)
  assert.equal(res.statusCode, 401)
  assert.deepEqual(res.body, {error: 'invalid_webhook_auth'})
})

test('HDFC Vercel routes import without HDFC credentials', async () => {
  for (const path of ['../api/hdfc-checkout.js', '../api/hdfc-confirm.js', '../api/hdfc-webhook.js', '../api/hdfc-reconcile.js']) {
    const {default: handler} = await import(path)
    assert.equal(typeof handler, 'function')
  }
})