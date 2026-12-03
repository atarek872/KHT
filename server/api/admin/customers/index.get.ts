import { requireAdmin } from '../../../utils/adminAuth'
import { listCustomers, searchCustomers } from '../../../services/adminCustomers'

export default defineEventHandler(async (event) => {
  const { database } = await requireAdmin(event)
  const query = String(getQuery(event).q || '').trim()
  const params = getQuery(event)
  const mode = params.mode
  if (mode === 'lookup') return { items: await searchCustomers(database, query) }
  return listCustomers(database, query, {
    purchase:
      params.purchase === 'purchased' || params.purchase === 'not-purchased'
        ? params.purchase
        : 'all',
    returns:
      params.returns === 'returned' || params.returns === 'not-returned' ? params.returns : 'all',
    page: Number(params.page) || 1,
  })
})
