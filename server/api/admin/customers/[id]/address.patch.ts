import { requireAdmin } from '../../../../utils/adminAuth'
import { requireJsonBody, requireSameOrigin } from '../../../../utils/requestGuards'
import { updateCustomerAddress, validateAdminAddress } from '../../../../services/adminAddress'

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
      address: await updateCustomerAddress(
        database,
        getRouterParam(event, 'id') || '',
        input,
        email,
      ),
    }
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : ''
    throw createError({
      statusCode: code === 'CUSTOMER_NOT_FOUND' ? 404 : code === 'ADDRESS_CONFLICT' ? 409 : 400,
      statusMessage:
        code === 'CUSTOMER_NOT_FOUND'
          ? 'Customer not found.'
          : code === 'ADDRESS_CONFLICT'
            ? 'Address changed. Reload and try again.'
            : 'Choose an available delivery governorate.',
    })
  }
})
