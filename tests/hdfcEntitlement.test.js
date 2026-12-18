import assert from 'node:assert/strict'
import test from 'node:test'
import {createHdfcEntitlementChecker} from '../lib/hdfcEntitlement.js'

const now = new Date('2026-11-20T12:00:00Z')

test('grants access only while the stored entitlement is unexpired', async () => {
  const checker = createHdfcEntitlementChecker({
    query: async (sql, values) => {
      assert.match(sql, /memberstack_member_id = \$1/)
      assert.deepEqual(values, ['mem_test'])
      return {rows: [{premium_until: new Date(now.getTime() + 1000)}]}
    },
    clock: () => now,
  })
  assert.equal(await checker('mem_test'), true)
})

test('denies access at expiry and when there is no entitlement', async () => {
  const expired = createHdfcEntitlementChecker({
    query: async () => ({rows: [{premium_until: now}]}),
    clock: () => now,
  })
  const missing = createHdfcEntitlementChecker({query: async () => ({rows: []}), clock: () => now})
  assert.equal(await expired('mem_test'), false)
  assert.equal(await missing('mem_test'), false)
})

test('invalid member IDs do not query the database', async () => {
  const checker = createHdfcEntitlementChecker({query: async () => assert.fail('unexpected query')})
  assert.equal(await checker('mem_../other'), false)
})