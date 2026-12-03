import { requireAdmin } from '../../../../utils/adminAuth'
import { requireJsonBody, requireSameOrigin } from '../../../../utils/requestGuards'
import { updateOrderAddress, validateAdminAddress } from '../../../../services/adminAddress'

export default defineEventHandler(async (event) => {
  const { database, email } = await requireAdmin(event)
  requireSameOrigin(event)
  const body = await requireJsonBody(event, 2048)
  let input
  try {
    input = validateAdminAddress(body)
  } catch {
    throw createError({
      statusCode: 400,
      statusMessage: 'Enter a valid street, city and governorate.',
    })
  }
  try {
    return {
      address: await updateOrderAddress(database, getRouterParam(event, 'id') || '', input, email),
    }
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : ''
    throw createError({
      statusCode: code === 'ORDER_NOT_FOUND' ? 404 : code === 'ADDRESS_CONFLICT' ? 409 : 400,
      statusMessage:
        code === 'ORDER_NOT_FOUND'
          ? 'Order not found.'
          : code === 'ADDRESS_CONFLICT'
            ? 'Order changed. Reload and try again.'
            : code === 'ORDER_REGION_CHANGE'
              ? 'Changing governorate also changes shipping. Cancel and recreate this order with the new rate.'
              : 'Delivery address can only be edited before the order is completed or cancelled.',
    })
  }
})
