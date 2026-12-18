const ORDER_ID_PATTERN = /^[A-Za-z0-9]{1,20}$/
const CURRENCY_PATTERN = /^[A-Z]{3}$/

export class HdfcError extends Error {
  constructor(code, status = 503) {
    super(code)
    this.code = code
    this.status = status
  }
}

function httpsUrl(value, code) {
  let url
  try { url = new URL(value) } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new HdfcError(code)
  }
  return url
}

export function createHdfcClient({
  baseUrl,
  apiKey,
  merchantId,
  resellerId,
  sessionApiVersion,
  orderStatusApiVersion,
  paymentHosts,
  fetchImpl = fetch,
}) {
  let base
  try { base = new URL(baseUrl) } catch {}
  if (!base || base.protocol !== 'https:' || base.username || base.password ||
      base.search || base.hash || !apiKey || !merchantId) {
    throw new HdfcError('hdfc_not_configured')
  }
  const allowedPaymentHosts = new Set(paymentHosts?.length ? paymentHosts : [base.hostname])
  const headersFor = (customerId, version) => {
    const headers = {
      Authorization: `Basic ${Buffer.from(apiKey, 'utf8').toString('base64')}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'x-merchantid': merchantId,
      'x-customerid': customerId,
    }
    if (resellerId) headers['x-resellerid'] = resellerId
    if (version) headers.version = version
    return headers
  }

  async function request(path, options) {
    let response
    try {
      response = await fetchImpl(new URL(path, base), {
        ...options,
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
        cache: 'no-store',
      })
    } catch {
      throw new HdfcError('hdfc_unavailable')
    }
    const result = await response.json().catch(() => null)
    if (!response.ok || !result || typeof result !== 'object') {
      throw new HdfcError('hdfc_unavailable')
    }
    return result
  }

  async function createSession({
    orderId,
    amount,
    currency,
    customerId,
    customerEmail,
    customerPhone,
    clientId,
    returnUrl,
    description = 'Critical Collective annual access',
  }) {
    if (typeof orderId !== 'string' || !ORDER_ID_PATTERN.test(orderId) ||
        typeof amount !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(amount) ||
        !CURRENCY_PATTERN.test(currency) || typeof customerId !== 'string' || !customerId ||
        typeof clientId !== 'string' || !clientId) {
      throw new HdfcError('invalid_hdfc_order', 400)
    }
    const returnDestination = httpsUrl(returnUrl, 'invalid_hdfc_return_url')
    if (returnDestination.pathname === '/') throw new HdfcError('invalid_hdfc_return_url', 400)

    const body = {
      order_id: orderId,
      amount,
      customer_id: customerId,
      payment_page_client_id: clientId,
      action: 'paymentPage',
      currency,
      return_url: returnDestination.href,
      description,
    }
    if (customerEmail) body.customer_email = customerEmail
    if (customerPhone) body.customer_phone = customerPhone

    const result = await request('session', {
      method: 'POST',
      headers: headersFor(customerId, sessionApiVersion),
      body: JSON.stringify(body),
    })
    if (result.order_id !== orderId || result.status !== 'NEW') {
      throw new HdfcError('hdfc_invalid_session_response')
    }
    let paymentUrl
    try { paymentUrl = new URL(result.payment_links?.web) } catch {}
    if (!paymentUrl || paymentUrl.protocol !== 'https:' || paymentUrl.username ||
        paymentUrl.password || !allowedPaymentHosts.has(paymentUrl.hostname)) {
      throw new HdfcError('hdfc_invalid_payment_url')
    }
    return {orderId, status: result.status, paymentUrl: paymentUrl.href}
  }

  async function getOrderStatus({orderId, customerId}) {
    if (typeof orderId !== 'string' || !ORDER_ID_PATTERN.test(orderId) ||
        typeof customerId !== 'string' || !customerId) {
      throw new HdfcError('invalid_hdfc_order', 400)
    }
    const result = await request(`orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: headersFor(customerId, orderStatusApiVersion),
    })
    if (result.order_id !== orderId || typeof result.status !== 'string') {
      throw new HdfcError('hdfc_invalid_status_response')
    }
    return result
  }

  return {createSession, getOrderStatus, merchantId}
}