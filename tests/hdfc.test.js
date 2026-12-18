import assert from 'node:assert/strict'
import test from 'node:test'
import {createHdfcClient, HdfcError} from '../lib/hdfc.js'

const config = {
  baseUrl: 'https://smartgateway.hdfcuat.bank.in',
  apiKey: 'uat-key-placeholder',
  merchantId: 'merchant-test',
  resellerId: 'reseller-test',
  sessionApiVersion: '2024-05-01',
  orderStatusApiVersion: '2023-06-30',
  paymentHosts: ['smartgateway.hdfcuat.bank.in'],
}

function response(payload, status = 200) {
  return {ok: status >= 200 && status < 300, status, json: async () => payload}
}

function sessionResponse(orderId, url = 'https://smartgateway.hdfcuat.bank.in/orders/provider-id/payment-page') {
  return response({
    order_id: orderId,
    status: 'NEW',
    payment_links: {web: url},
  })
}

test('creates a UAT session with server-owned merchant headers and raw API-key Basic Auth', async () => {
  let requestUrl
  let requestOptions
  const client = createHdfcClient({...config, fetchImpl: async (url, options) => {
    requestUrl = url
    requestOptions = options
    return sessionResponse('CCABC123XYZ987')
  }})

  const result = await client.createSession({
    orderId: 'CCABC123XYZ987',
    amount: '365.00',
    currency: 'INR',
    customerId: 'cc_member_opaque',
    customerEmail: 'reader@example.test',
    customerPhone: '9876543210',
    clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
  })

  assert.equal(requestUrl.href, 'https://smartgateway.hdfcuat.bank.in/session')
  assert.equal(requestOptions.method, 'POST')
  assert.equal(requestOptions.redirect, 'error')
  assert.equal(requestOptions.cache, 'no-store')
  assert.equal(requestOptions.headers.Authorization,
    `Basic ${Buffer.from('uat-key-placeholder').toString('base64')}`)
  assert.equal(requestOptions.headers['x-merchantid'], 'merchant-test')
  assert.equal(requestOptions.headers['x-customerid'], 'cc_member_opaque')
  assert.equal(requestOptions.headers['x-resellerid'], 'reseller-test')
  assert.equal(requestOptions.headers.version, '2024-05-01')
  assert.deepEqual(JSON.parse(requestOptions.body), {
    order_id: 'CCABC123XYZ987',
    amount: '365.00',
    customer_id: 'cc_member_opaque',
    customer_email: 'reader@example.test',
    customer_phone: '9876543210',
    payment_page_client_id: 'hdfcmaster',
    action: 'paymentPage',
    currency: 'INR',
    return_url: 'https://publication.example/payment-return',
    description: 'Critical Collective annual access',
  })
  assert.deepEqual(result, {
    orderId: 'CCABC123XYZ987',
    status: 'NEW',
    paymentUrl: 'https://smartgateway.hdfcuat.bank.in/orders/provider-id/payment-page',
  })
})

test('queries order status server-to-server and requires matching order ID', async () => {
  let requestUrl
  let requestOptions
  const client = createHdfcClient({...config, fetchImpl: async (url, options) => {
    requestUrl = url
    requestOptions = options
    assert.equal(options.method, 'GET')
    return response({order_id: 'CCABC123XYZ987', status: 'CHARGED', amount: '365.00', currency: 'INR'})
  }})

  const result = await client.getOrderStatus({orderId: 'CCABC123XYZ987', customerId: 'cc_member_opaque'})
  assert.equal(requestUrl.href, 'https://smartgateway.hdfcuat.bank.in/orders/CCABC123XYZ987')
  assert.equal(requestOptions.headers.version, '2023-06-30')
  assert.equal(result.status, 'CHARGED')
})

test('rejects invalid order IDs, amounts, currency and redirecting return URLs', async () => {
  const client = createHdfcClient({...config, fetchImpl: async () => assert.fail('unexpected request')})
  const valid = {
    orderId: 'CCABC123XYZ987', amount: '365.00', currency: 'INR',
    customerId: 'cc_member_opaque', clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
  }
  for (const changes of [
    {orderId: 'order_id_with_symbol'},
    {orderId: '123456789012345678901'},
    {amount: '365.001'},
    {currency: 'inr'},
    {returnUrl: 'https://publication.example/payment-return?x=1'},
    {returnUrl: 'http://publication.example/payment-return'},
  ]) {
    await assert.rejects(client.createSession({...valid, ...changes}), HdfcError)
  }
})

test('rejects payment links outside the configured HTTPS host allowlist', async () => {
  const client = createHdfcClient({...config, fetchImpl: async () =>
    sessionResponse('CCABC123XYZ987', 'https://attacker.example/pay')})
  await assert.rejects(client.createSession({
    orderId: 'CCABC123XYZ987', amount: '365.00', currency: 'INR',
    customerId: 'cc_member_opaque', clientId: 'hdfcmaster',
    returnUrl: 'https://publication.example/payment-return',
  }), error => error.code === 'hdfc_invalid_payment_url')
})

test('maps provider failures to safe HDFC errors', async () => {
  const client = createHdfcClient({...config, fetchImpl: async () =>
    response({error_message: 'must not escape'}, 401)})
  await assert.rejects(client.getOrderStatus({
    orderId: 'CCABC123XYZ987', customerId: 'cc_member_opaque',
  }), error => error.code === 'hdfc_unavailable' && !error.message.includes('must not escape'))
})