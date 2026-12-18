import {isIP} from 'node:net'
import {query as databaseQuery} from './database.js'

export function createInstitutionEntitlementChecker({
  query = databaseQuery,
  clock = () => new Date(),
} = {}) {
  return async function hasInstitutionalPremiumAccess(clientIp) {
    if (typeof clientIp !== 'string' || isIP(clientIp) === 0) return false

    const {rows} = await query(
      `SELECT EXISTS (
         SELECT 1
         FROM institution_ip_ranges AS ip_range
         JOIN institutions AS institution
           ON institution.id = ip_range.institution_id
         WHERE ip_range.enabled = true
           AND institution.status = 'active'
           AND institution.valid_from <= $2
           AND (institution.valid_until IS NULL OR institution.valid_until > $2)
           AND $1::inet <<= ip_range.cidr
       ) AS allowed`,
      [clientIp, clock()]
    )
    return rows[0]?.allowed === true
  }
}

export function createInstitutionAwarePremiumChecker({
  hasIndividualPremiumAccess,
  hasInstitutionalPremiumAccess,
}) {
  return async function hasPremiumAccess(memberId, clientIp) {
    let individualFailure
    try {
      if (await hasIndividualPremiumAccess(memberId)) return true
    } catch (error) {
      individualFailure = error
    }

    try {
      if (await hasInstitutionalPremiumAccess(clientIp)) return true
    } catch (error) {
      throw individualFailure ?? error
    }

    if (individualFailure) throw individualFailure
    return false
  }
}