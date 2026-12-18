import {timingSafeEqual} from 'node:crypto'
import {HdfcError} from './hdfc.js'

const TOKEN_PATTERN = /^Bearer\s+(\S+)$/i

function setHeaders(req, res, allowedOrigins, methods, cors = true) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  res.setHeader('CDN-Cache-Control', 'no-store')
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store')
  res.setHeader('Vary', 'Origin, Authorization')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!allowedOrigins.length && cors) {
    res.status(503).json({error: 'checkout_not_configured'})
    return false
  }
  const origin = req.headers?.origin
  if (cors && origin && !allowedOrigins.includes(origin)) {
    res.status(403).json({error: 'origin_not_allowed'})
    return false
  }
  if (cors && origin) res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Methods', `${methods}, OPTIONS`)
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return false
  }
  if (!methods.split(', ').includes(req.method)) {
    res.setHeader('Allow', `${methods}, OPTIONS`)
    res.status(405).json({error: 'method_not_allowed'})
    return false
  }
  return true
}

function parseJsonBody(req, res) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')) {
    res.status(415).json({error: 'json_required'})
    return null
  }
  let body = req.body
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > 4096) {
      res.status(400).json({error: 'invalid_request'})
      return null
    }
    try { body = JSON.parse(body) } catch {
      res.status(400).json({error: 'invalid_request'})
      return null
    }
  }
  if (!body || Array.isArray(body) || typeof body !== 'object' ||
      Buffer.byteLength(JSON.stringify(body)) > 4096) {
    res.status(400).json({error: 'invalid_request'})
    return null
  }
  return body
}

function bearerToken(req) {
  const authorization = req.headers?.authorization
  return typeof authorization === 'string' ? TOKEN_PATTERN.exec(authorization)?.[1] : undefined
}

function sendFailure(res, error, defaultCode, logError) {
  const known = error instanceof HdfcError
  const code = known ? error.code : defaultCode
  const status = known ? error.status : 503
  if (status >= 500) logError(code)
  return res.status(status).json({error: code})
}

export function createHdfcCheckoutHandler({
  allowedOrigins,
  authenticate,
  checkout,
  logError = () => {},
}) {
  return async function handler(req, res) {
    if (!setHeaders(req, res, allowedOrigins, 'POST')) return
    const body = parseJsonBody(req, res)
    if (!body) return
    if (Object.keys(body).length !== 2 ||
        !Object.keys(body).every(key => ['currency', 'requestId'].includes(key)) ||
        !['INR', 'USD'].includes(body.currency) ||
        typeof body.requestId !== 'string') {
      return res.status(400).json({error: 'invalid_checkout_request'})
    }
    const token = bearerToken(req)
    if (!token) return res.status(401).json({error: 'login_required'})
    try {
      const member = await authenticate(token)
      if (!member?.id) return res.status(401).json({error: 'invalid_session'})
      const result = await checkout({
        memberId: member.id,
        email: member.email,
        phone: member.phone,
        currency: body.currency,
        requestId: body.requestId,
      })
      return res.status(200).json({url: result.paymentUrl, orderId: result.orderId})
    } catch (error) {
      return sendFailure(res, error, 'checkout_unavailable', logError)
    }
  }
}

function matchesBearerSecret(header, secret) {
  if (typeof header !== 'string') return false
  const match = /^Bearer\s+(\S+)$/i.exec(header)
  if (!match) return false
  const provided = Buffer.from(match[1])
  const expected = Buffer.from(secret)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export function createHdfcReconcileHandler({
  secret = () => process.env.CRON_SECRET,
  reconcile,
  logError = () => {},
}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('CDN-Cache-Control', 'no-store')
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return res.status(405).json({error: 'method_not_allowed'})
    }
    const expectedSecret = secret()
    if (typeof expectedSecret !== 'string' || !expectedSecret) {
      return res.status(503).json({error: 'reconciliation_not_configured'})
    }
    if (!matchesBearerSecret(req.headers?.authorization, expectedSecret)) {
      return res.status(401).json({error: 'unauthorized'})
    }
    try {
      return res.status(200).json({ok: true, ...await reconcile()})
    } catch (error) {
      logError(error?.code || 'reconciliation_failed')
      return res.status(503).json({error: 'reconciliation_unavailable'})
    }
  }
}

export function createHdfcConfirmHandler({
  allowedOrigins,
  authenticate,
  confirmOrder,
  logError = () => {},
}) {
  return async function handler(req, res) {
    if (!setHeaders(req, res, allowedOrigins, 'POST')) return
    const body = parseJsonBody(req, res)
    if (!body) return
    if (Object.keys(body).length !== 1 || typeof body.orderId !== 'string') {
      return res.status(400).json({error: 'invalid_confirmation_request'})
    }
    const token = bearerToken(req)
    if (!token) return res.status(401).json({error: 'login_required'})
    try {
      const member = await authenticate(token)
      if (!member?.id) return res.status(401).json({error: 'invalid_session'})
      return res.status(200).json(await confirmOrder({orderId: body.orderId, memberId: member.id}))
    } catch (error) {
      return sendFailure(res, error, 'payment_status_unavailable', logError)
    }
  }
}

function matchesBasicCredentials(header, username, password) {
  if (!username || !password || typeof header !== 'string') return false
  const match = /^Basic\s+([A-Za-z0-9+/]+={0,2})$/i.exec(header)
  if (!match) return false
  let decoded
  try { decoded = Buffer.from(match[1], 'base64').toString('utf8') } catch { return false }
  const separator = decoded.indexOf(':')
  if (separator < 0) return false
  const providedUser = Buffer.from(decoded.slice(0, separator))
  const providedPassword = Buffer.from(decoded.slice(separator + 1))
  const expectedUser = Buffer.from(username)
  const expectedPassword = Buffer.from(password)
  return providedUser.length === expectedUser.length &&
    providedPassword.length === expectedPassword.length &&
    timingSafeEqual(providedUser, expectedUser) &&
    timingSafeEqual(providedPassword, expectedPassword)
}

export function createHdfcWebhookHandler({
  username,
  password,
  confirmOrder,
  recordEvent,
  logError = () => {},
}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('CDN-Cache-Control', 'no-store')
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return res.status(405).json({error: 'method_not_allowed'})
    }
    if (!username || !password) return res.status(503).json({error: 'webhook_not_configured'})
    if (!matchesBasicCredentials(req.headers?.authorization, username, password)) {
      return res.status(401).json({error: 'invalid_webhook_auth'})
    }
    const body = parseJsonBody(req, res)
    if (!body) return
    const eventId = body.id
    const eventName = body.event_name
    const orderId = body.content?.order?.order_id
    if (typeof eventId !== 'string' || eventId.length > 128 ||
        typeof eventName !== 'string' || eventName.length > 80 ||
        typeof orderId !== 'string') {
      return res.status(400).json({error: 'invalid_webhook_payload'})
    }
    try {
      const result = await confirmOrder({orderId})
      await recordEvent({eventId, eventName, orderId})
      return res.status(200).json({received: true, status: result.status})
    } catch (error) {
      if (error instanceof HdfcError && error.code === 'order_not_found') {
        return res.status(200).json({received: true, ignored: true})
      }
      return sendFailure(res, error, 'webhook_processing_failed', logError)
    }
  }
}