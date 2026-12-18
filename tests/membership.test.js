import assert from 'node:assert/strict'
import test from 'node:test'
import {createMeHandler} from '../lib/membership.js'

test('membership status passes Vercel client IP to the shared entitlement checker', async () => {
  const response = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
    end() { return this },
  }
  const handler = createMeHandler({
    authenticate: async () => ({id: 'mem_verified'}),
    hasPremiumAccess: async (memberId, clientIp) => {
      assert.equal(memberId, 'mem_verified')
      assert.equal(clientIp, '198.51.100.27')
      return true
    },
    allowedOrigins: ['https://publication.example'],
  })
  await handler({method: 'GET', headers: {
    origin: 'https://publication.example',
    authorization: 'Bearer member-token',
    'x-forwarded-for': '198.51.100.27',
  }}, response)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, {premium: true})
})