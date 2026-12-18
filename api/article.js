import {createArticleHandler} from '../lib/articleAccess.js'
import {createMemberAuthenticator} from '../lib/memberstack.js'
import {createPremiumChecker} from '../lib/chargebee.js'
import {createHdfcEntitlementChecker} from '../lib/hdfcEntitlement.js'
import {
  createInstitutionAwarePremiumChecker,
  createInstitutionEntitlementChecker,
} from '../lib/institutionEntitlement.js'
import {fetchProtectedArticleBySlug} from '../lib/sanity.js'

const splitValues = value => (value || '').split(',').map(item => item.trim()).filter(Boolean)
const hasIndividualPremiumAccess = process.env.HDFC_ACCESS_ENABLED === 'true'
  ? createHdfcEntitlementChecker()
  : createPremiumChecker({
      site: process.env.CHARGEBEE_SITE,
      apiKey: process.env.CHARGEBEE_API_KEY,
      priceIds: splitValues(process.env.CHARGEBEE_PREMIUM_PRICE_IDS),
    })
const hasPremiumAccess = createInstitutionAwarePremiumChecker({
  hasIndividualPremiumAccess,
  hasInstitutionalPremiumAccess: createInstitutionEntitlementChecker(),
})

export default createArticleHandler({
  allowedOrigins: splitValues(process.env.ALLOWED_ORIGINS),
  authenticate: createMemberAuthenticator({
    appId: process.env.MEMBERSTACK_APP_ID,
    secretKey: process.env.MEMBERSTACK_SECRET_KEY,
  }),
  fetchArticle: fetchProtectedArticleBySlug,
  hasPremiumAccess,
})