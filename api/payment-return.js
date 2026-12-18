const FRAMER_RETURN_PATH = '/payment-return'
const ORDER_ID_PATTERN = /^CC[A-F0-9]{18}$/

function parseBody(req) {
  if (typeof req.body === 'string') {
    if (/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')) {
      try { return JSON.parse(req.body) } catch { return null }
    }
    try { return Object.fromEntries(new URLSearchParams(req.body).entries()) } catch { return null }
  }
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body
  return null
}

function getOrderId(req) {
  const query = req.query && typeof req.query === 'object' ? req.query : {}
  const candidates = [
    query.order_id,
    query.orderId,
    req.body?.order_id,
    req.body?.orderId,
    req.body?.content?.order?.order_id,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && ORDER_ID_PATTERN.test(candidate)) return candidate
  }
  return null
}

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!['GET', 'POST'].includes(req.method || '')) {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({error: 'method_not_allowed'})
  }

  let body = null
  if (req.method === 'POST') {
    body = parseBody(req)
  }
  req.body = body

  const orderId = getOrderId(req)
  const destination = new URL(FRAMER_RETURN_PATH, 'https://critical-collective-main.framer.website')
  if (orderId) destination.searchParams.set('order_id', orderId)
  return res.redirect(303, destination.href)
}
