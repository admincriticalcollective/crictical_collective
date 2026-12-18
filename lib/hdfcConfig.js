import {HdfcError} from './hdfc.js'

const splitValues = value => (value || '').split(',').map(item => item.trim()).filter(Boolean)

export function parseHdfcConfig(env = process.env) {
  if (env.HDFC_ENABLED !== 'true') throw new HdfcError('hdfc_not_configured')

  const termDays = Number(env.HDFC_TERM_DAYS)
  const renewalWindowDays = Number(env.HDFC_RENEWAL_WINDOW_DAYS ?? 30)
  const prices = {INR: env.HDFC_PRICE_INR, USD: env.HDFC_PRICE_USD}
  if (!Number.isSafeInteger(termDays) || termDays < 1 ||
      !Number.isSafeInteger(renewalWindowDays) || renewalWindowDays < 0 ||
      !env.HDFC_CLIENT_ID || !env.HDFC_RETURN_URL ||
      !Object.values(prices).some(Boolean)) {
    throw new HdfcError('hdfc_not_configured')
  }

  return {
    baseUrl: env.HDFC_BASE_URL,
    apiKey: env.HDFC_API_KEY,
    merchantId: env.HDFC_MERCHANT_ID,
    resellerId: env.HDFC_RESELLER_ID,
    sessionApiVersion: env.HDFC_SESSION_API_VERSION,
    orderStatusApiVersion: env.HDFC_ORDER_STATUS_API_VERSION,
    paymentHosts: splitValues(env.HDFC_PAYMENT_HOSTS),
    clientId: env.HDFC_CLIENT_ID,
    returnUrl: env.HDFC_RETURN_URL,
    prices,
    termDays,
    renewalWindowDays,
    webhookUsername: env.HDFC_WEBHOOK_USERNAME,
    webhookPassword: env.HDFC_WEBHOOK_PASSWORD,
    responseKey: env.HDFC_RESPONSE_KEY,
    memberstackPhoneField: env.MEMBERSTACK_PHONE_FIELD || 'phone',
  }
}