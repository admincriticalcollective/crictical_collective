import assert from 'node:assert/strict'
import test from 'node:test'
import {parseHdfcConfig} from '../lib/hdfcConfig.js'

const valid = {
  HDFC_ENABLED: 'true',
  HDFC_BASE_URL: 'https://smartgateway.hdfcuat.bank.in',
  HDFC_API_KEY: 'unit-test-placeholder',
  HDFC_MERCHANT_ID: 'merchant-test',
  HDFC_CLIENT_ID: 'hdfcmaster',
  HDFC_PAYMENT_HOSTS: 'smartgateway.hdfcuat.bank.in',
  HDFC_RETURN_URL: 'https://publication.example/payment-return',
  HDFC_PRICE_INR: '365.00',
  HDFC_TERM_DAYS: '365',
}

test('HDFC is disabled unless explicitly enabled', () => {
  assert.throws(() => parseHdfcConfig({...valid, HDFC_ENABLED: 'false'}), {
    code: 'hdfc_not_configured',
  })
})

test('requires a UAT price, valid term, client ID and return URL', () => {
  for (const changes of [
    {HDFC_PRICE_INR: '', HDFC_PRICE_USD: ''},
    {HDFC_TERM_DAYS: '0'},
    {HDFC_TERM_DAYS: '365.5'},
    {HDFC_CLIENT_ID: ''},
    {HDFC_RETURN_URL: ''},
  ]) {
    assert.throws(() => parseHdfcConfig({...valid, ...changes}), {
      code: 'hdfc_not_configured',
    })
  }
})

test('parses payment hosts and keeps USD optional', () => {
  const config = parseHdfcConfig({...valid, HDFC_PAYMENT_HOSTS: 'host-a.example, host-b.example'})
  assert.deepEqual(config.paymentHosts, ['host-a.example', 'host-b.example'])
  assert.equal(config.prices.INR, '365.00')
  assert.equal(config.prices.USD, undefined)
  assert.equal(config.renewalWindowDays, 30)
})