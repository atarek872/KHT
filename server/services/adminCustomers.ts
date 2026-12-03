import type {
  AdminCustomerDetail,
  AdminCustomerSummary,
  AdminCustomerListResponse,
  CustomerPurchaseFilter,
  CustomerReturnFilter,
  CustomerSearchResult,
} from '../../shared/adminCustomer'
import type { AdminOrderSummary } from '../../shared/adminOrder'
import type { D1Database } from '../utils/d1'

type CustomerSummaryRow = Omit<
  AdminCustomerSummary,
  'ordersCount' | 'purchasedOrders' | 'returnedOrders' | 'returnedExchanges' | 'totalSpent'
> & {
  ordersCount: number | string
  purchasedOrders: number | string
  returnedOrders: number | string
  returnedExchanges: number | string
  totalSpent: number | string
}

const mapSummary = (row: CustomerSummaryRow): AdminCustomerSummary => ({
  ...row,
  email: row.email || undefined,
  lastOrderAt: row.lastOrderAt || undefined,
  ordersCount: Number(row.ordersCount),
  purchasedOrders: Number(row.purchasedOrders),
  returnedOrders: Number(row.returnedOrders),
  returnedExchanges: Number(row.returnedExchanges),
  totalSpent: Number(row.totalSpent),
})

export async function listCustomers(
  database: D1Database,
  query = '',
  filters: {
    purchase?: CustomerPurchaseFilter
    returns?: CustomerReturnFilter
    page?: number
  } = {},
): Promise<AdminCustomerListResponse> {
  const search = query.trim().slice(0, 80)
  const page = Math.max(1, Math.min(10000, Math.trunc(filters.page || 1)))
  const pageSize = 25
  const clauses: string[] = []
  const values: unknown[] = []
  if (search) {
    clauses.push("(s.phone LIKE ? OR s.name LIKE ? OR COALESCE(s.email, '') LIKE ?)")
    const like = `%${search}%`
    values.push(like, like, like)
  }
  if (filters.purchase === 'purchased') clauses.push('s.purchasedOrders > 0')
  if (filters.purchase === 'not-purchased') clauses.push('s.purchasedOrders = 0')
  if (filters.returns === 'returned') clauses.push('(s.returnedOrders + s.returnedExchanges) > 0')
  if (filters.returns === 'not-returned')
    clauses.push('(s.returnedOrders + s.returnedExchanges) = 0')
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const stats = `WITH customer_stats AS (
    SELECT c.id, c.name, c.phone, c.email, c.created_at AS createdAt,
      COUNT(o.id) AS ordersCount,
      COALESCE(SUM(CASE WHEN (o.payment_status = 'paid' OR o.fulfillment_status = 'delivered')
        AND o.fulfillment_status NOT IN ('cancelled','returned') THEN o.total ELSE 0 END), 0) AS totalSpent,
      COALESCE(SUM(CASE WHEN o.fulfillment_status = 'delivered' OR
        (o.payment_status = 'paid' AND o.fulfillment_status NOT IN ('cancelled','returned'))
        THEN 1 ELSE 0 END), 0) AS purchasedOrders,
      COALESCE(SUM(CASE WHEN o.fulfillment_status = 'returned' THEN 1 ELSE 0 END), 0) AS returnedOrders,
      (SELECT COUNT(*) FROM order_component_exchanges x JOIN orders ox ON ox.id=x.order_id
        WHERE ox.customer_id=c.id AND x.returned_received=1) AS returnedExchanges,
      MAX(o.created_at) AS lastOrderAt
    FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
    GROUP BY c.id)
  `
  const priority = search
    ? `CASE WHEN s.phone LIKE ? THEN 0 WHEN s.name LIKE ? THEN 1
       WHEN COALESCE(s.email, '') LIKE ? THEN 2 ELSE 3 END,`
    : ''
  const prefixes = search ? Array(3).fill(`${search}%`) : []
  const [count, summary, rows] = await Promise.all([
    database
      .prepare(`${stats} SELECT COUNT(*) AS total FROM customer_stats s ${where}`)
      .bind(...values)
      .first<{ total: number }>(),
    database
      .prepare(
        `${stats} SELECT COUNT(*) AS customers,
      COALESCE(SUM(CASE WHEN purchasedOrders>0 THEN 1 ELSE 0 END),0) AS buyers,
      COALESCE(SUM(CASE WHEN returnedOrders+returnedExchanges>0 THEN 1 ELSE 0 END),0) AS returners
      FROM customer_stats`,
      )
      .first<{ customers: number; buyers: number; returners: number }>(),
    database
      .prepare(
        `${stats} SELECT s.id,s.name,s.phone,s.email,s.ordersCount,s.purchasedOrders,
      s.returnedOrders,s.returnedExchanges,s.totalSpent,s.lastOrderAt
      FROM customer_stats s ${where} ORDER BY ${priority} s.lastOrderAt DESC, s.createdAt DESC
      LIMIT ? OFFSET ?`,
      )
      .bind(...values, ...prefixes, pageSize, (page - 1) * pageSize)
      .all<CustomerSummaryRow>(),
  ])
  return {
    items: (rows.results || []).map(mapSummary),
    total: Number(count?.total || 0),
    page,
    pageSize,
    summary: {
      customers: Number(summary?.customers || 0),
      buyers: Number(summary?.buyers || 0),
      returners: Number(summary?.returners || 0),
    },
  }
}

export async function searchCustomers(database: D1Database, query: string) {
  const search = query.trim()
  if (search.length < 2) return []
  const like = `%${search}%`
  const prefix = `${search}%`
  const result = await database
    .prepare(
      `SELECT id, name, phone, email, address, governorate, city
    FROM customers WHERE phone LIKE ? OR name LIKE ? OR COALESCE(email, '') LIKE ?
    ORDER BY CASE WHEN phone LIKE ? THEN 0 WHEN name LIKE ? THEN 1
      WHEN COALESCE(email, '') LIKE ? THEN 2 ELSE 3 END, created_at DESC LIMIT 10`,
    )
    .bind(like, like, like, prefix, prefix, prefix)
    .all<CustomerSearchResult>()
  return result.results || []
}

export async function getCustomer(
  database: D1Database,
  id: string,
): Promise<AdminCustomerDetail | null> {
  const customer = await database
    .prepare(
      `SELECT c.id, c.name, c.phone, c.email,
    c.address, c.governorate, c.city, c.created_at AS createdAt,
    COUNT(o.id) AS ordersCount,
    COALESCE(SUM(CASE WHEN (o.payment_status = 'paid' OR o.fulfillment_status = 'delivered')
      AND o.fulfillment_status NOT IN ('cancelled','returned')
      THEN o.total ELSE 0 END), 0) AS totalSpent,
    COALESCE(SUM(CASE WHEN o.fulfillment_status = 'delivered' OR
      (o.payment_status = 'paid' AND o.fulfillment_status NOT IN ('cancelled','returned'))
      THEN 1 ELSE 0 END), 0) AS purchasedOrders,
    COALESCE(SUM(CASE WHEN o.fulfillment_status = 'returned' THEN 1 ELSE 0 END), 0) AS returnedOrders,
    (SELECT COUNT(*) FROM order_component_exchanges x JOIN orders ox ON ox.id=x.order_id
      WHERE ox.customer_id=c.id AND x.returned_received=1) AS returnedExchanges,
    MAX(o.created_at) AS lastOrderAt
    FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
    WHERE c.id = ? GROUP BY c.id`,
    )
    .bind(id)
    .first<
      CustomerSummaryRow & {
        address: string
        governorate: string
        city: string
        createdAt: string
      }
    >()
  if (!customer) return null
  const orders = await database
    .prepare(
      `SELECT o.id, o.number, c.name AS customerName,
    c.phone AS customerPhone, o.total, o.payment_method AS paymentMethod,
    o.payment_status AS paymentStatus, o.fulfillment_status AS fulfillmentStatus,
    o.source, o.created_at AS createdAt FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.customer_id = ? ORDER BY o.created_at DESC LIMIT 100`,
    )
    .bind(id)
    .all<AdminOrderSummary>()
  return {
    ...mapSummary(customer),
    address: customer.address,
    governorate: customer.governorate,
    city: customer.city,
    createdAt: customer.createdAt,
    orders: orders.results || [],
  }
}
