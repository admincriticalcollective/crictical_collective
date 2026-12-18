import {createHdfcConfirmHandler} from '../lib/hdfcHandlers.js'
import {createHdfcRuntime} from '../lib/hdfcRuntime.js'
import {createMemberAuthenticator} from '../lib/memberstack.js'

const splitValues = value => (value || '').split(',').map(item => item.trim()).filter(Boolean)

export default createHdfcConfirmHandler({
  allowedOrigins: splitValues(process.env.ALLOWED_ORIGINS),
  authenticate: createMemberAuthenticator({
    appId: process.env.MEMBERSTACK_APP_ID,
    secretKey: process.env.MEMBERSTACK_SECRET_KEY,
    phoneField: process.env.MEMBERSTACK_PHONE_FIELD || 'phone',
  }),
  confirmOrder: async input => {
    const {orders} = createHdfcRuntime()
    return orders.confirmOrder(input)
  },
})