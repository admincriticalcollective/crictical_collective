import {query as databaseQuery} from './database.js'

export function createHdfcEntitlementChecker({
  query = databaseQuery,
  clock = () => new Date(),
} = {}) {
  return async function hasHdfcPremiumAccess(memberId) {
    if (typeof memberId !== 'string' || !/^mem_[A-Za-z0-9_-]{1,46}$/.test(memberId)) return false
    const {rows} = await query(
      'SELECT premium_until FROM hdfc_entitlements WHERE memberstack_member_id = $1',
      [memberId]
    )
    const premiumUntil = rows[0]?.premium_until
    return Boolean(premiumUntil && new Date(premiumUntil).getTime() > clock().getTime())
  }
}