import {query, withTransaction} from './database.js'
import {createHdfcClient} from './hdfc.js'
import {createHdfcOrderService} from './hdfcOrders.js'
import {parseHdfcConfig} from './hdfcConfig.js'

export function createHdfcRuntime() {
  const config = parseHdfcConfig()
  const hdfc = createHdfcClient(config)
  const orders = createHdfcOrderService({
    hdfc,
    prices: config.prices,
    termDays: config.termDays,
    clientId: config.clientId,
    returnUrl: config.returnUrl,
    renewalWindowDays: config.renewalWindowDays,
    query,
    transaction: withTransaction,
  })
  return {config, orders}
}