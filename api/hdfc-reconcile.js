import {createHdfcReconcileHandler} from '../lib/hdfcHandlers.js'
import {createHdfcRuntime} from '../lib/hdfcRuntime.js'

export default createHdfcReconcileHandler({
  reconcile: async () => {
    const {orders} = createHdfcRuntime()
    return orders.reconcileOpenOrders()
  },
})