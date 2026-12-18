import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createInstitutionAwarePremiumChecker,
  createInstitutionEntitlementChecker,
} from '../lib/institutionEntitlement.js'

const now = new Date('2026-11-25T12:00:00Z')

test('valid IPv4 is matched against active institution CIDRs and contract dates', async () => {
  let queryInput
  const checker = createInstitutionEntitlementChecker({
    query: async (sql, values) => {
      queryInput = {sql, values}
      return {rows: [{allowed: true}]}
    },
    clock: () => now,
  })
  assert.equal(await checker('198.51.100.27'), true)
  assert.match(queryInput.sql, /institution\.status = 'active'/)
  assert.match(queryInput.sql, /institution\.valid_until > \$2/)
  assert.match(queryInput.sql, /\$1::inet <<= ip_range\.cidr/)
  assert.deepEqual(queryInput.values, ['198.51.100.27', now])
})

test('valid IPv6 addresses can match an institution CIDR', async () => {
  const checker = createInstitutionEntitlementChecker({
    query: async (_sql, values) => {
      assert.deepEqual(values, ['2001:db8::5', now])
      return {rows: [{allowed: true}]}
    },
    clock: () => now,
  })
  assert.equal(await checker('2001:db8::5'), true)
})

test('invalid or missing IPs deny without querying Neon', async () => {
  const checker = createInstitutionEntitlementChecker({
    query: async () => assert.fail('invalid IP must not query Neon'),
  })
  for (const ip of [undefined, '', 'not-an-ip', '192.0.2.1, 198.51.100.1']) {
    assert.equal(await checker(ip), false)
  }
})

test('no active matching institution denies access', async () => {
  const checker = createInstitutionEntitlementChecker({
    query: async () => ({rows: [{allowed: false}]}),
    clock: () => now,
  })
  assert.equal(await checker('203.0.113.8'), false)
})

test('institution access grants premium when the personal billing provider denies', async () => {
  const checker = createInstitutionAwarePremiumChecker({
    hasIndividualPremiumAccess: async memberId => {
      assert.equal(memberId, 'mem_verified')
      return false
    },
    hasInstitutionalPremiumAccess: async clientIp => {
      assert.equal(clientIp, '198.51.100.27')
      return true
    },
  })
  assert.equal(await checker('mem_verified', '198.51.100.27'), true)
})

test('individual premium short-circuits the institution database lookup', async () => {
  const checker = createInstitutionAwarePremiumChecker({
    hasIndividualPremiumAccess: async () => true,
    hasInstitutionalPremiumAccess: async () => assert.fail('institution lookup should be skipped'),
  })
  assert.equal(await checker('mem_verified', '198.51.100.27'), true)
})

test('either valid entitlement grants access when the other provider is unavailable', async () => {
  const individuallyPaid = createInstitutionAwarePremiumChecker({
    hasIndividualPremiumAccess: async () => true,
    hasInstitutionalPremiumAccess: async () => { throw new Error('database unavailable') },
  })
  const institutionallyPaid = createInstitutionAwarePremiumChecker({
    hasIndividualPremiumAccess: async () => { throw new Error('billing unavailable') },
    hasInstitutionalPremiumAccess: async () => true,
  })
  assert.equal(await individuallyPaid('mem_verified', '203.0.113.8'), true)
  assert.equal(await institutionallyPaid('mem_verified', '203.0.113.8'), true)
})

test('no entitlement denies, while failed providers return an error for 503 handling', async () => {
  const denied = createInstitutionAwarePremiumChecker({
    hasIndividualPremiumAccess: async () => false,
    hasInstitutionalPremiumAccess: async () => false,
  })
  const unavailable = createInstitutionAwarePremiumChecker({
    hasIndividualPremiumAccess: async () => { throw new Error('billing unavailable') },
    hasInstitutionalPremiumAccess: async () => false,
  })
  assert.equal(await denied('mem_verified', '203.0.113.8'), false)
  await assert.rejects(unavailable('mem_verified', '203.0.113.8'), /billing unavailable/)
})