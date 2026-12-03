import { buildPersistedDashboardSnapshot, parseDashboardRange } from '../../services/dashboard'
import { requireAdmin } from '../../utils/adminAuth'

export default defineEventHandler(async (event) => {
  const { database } = await requireAdmin(event)
  const query = getQuery(event)
  let range
  try {
    range = parseDashboardRange(query.from, query.to)
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Choose valid start and end dates.' })
  }
  return buildPersistedDashboardSnapshot(database, range)
})
