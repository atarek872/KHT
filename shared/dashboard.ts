import type { AbandonedCartSummary } from './abandonedCart'
import type { OrderFulfillmentStatus, OrderPaymentStatus } from './adminOrder'

export interface DashboardRange {
  from: string
  to: string
}

export function isDashboardDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function cairoDashboardDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const value = (key: string) => parts.find((part) => part.type === key)?.value || ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

export function defaultDashboardRange(now = new Date()): DashboardRange {
  const to = cairoDashboardDate(now)
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10)
  return { from, to }
}
export type DashboardAvailability = 'available' | 'empty' | 'unavailable'

export interface DashboardMetric {
  key:
    | 'sales'
    | 'placedValue'
    | 'orders'
    | 'paidOrders'
    | 'averageOrderValue'
    | 'itemsSold'
    | 'returnedPieces'
    | 'keptPieces'
    | 'awaitingAction'
    | 'onDelivery'
    | 'delivered'
    | 'cancelled'
    | 'lowStock'
    | 'abandonedCarts'
    | 'recoveredCarts'
    | 'recoveredRevenue'
  label: string
  format: 'currency' | 'number'
  value: number | null
  availability: DashboardAvailability
  note: string
}

export interface DashboardSection<T> {
  availability: DashboardAvailability
  message: string
  items: T[]
}

export interface DashboardRecentOrder {
  id: string
  number: string
  customerName: string
  total: number
  paymentStatus: OrderPaymentStatus
  fulfillmentStatus: OrderFulfillmentStatus
  createdAt: string
}

export interface DashboardTopProduct {
  productName: string
  quantity: number
  revenue: number
}

export interface DashboardLowStockItem {
  id: string
  productName: string
  sku: string
  size: string
  color: string
  stock: number
}

export interface DashboardHeadline {
  collected: number | null
  outstanding: number | null
  stock: {
    set: { M: number | null; L: number | null }
    hoodie: { M: number | null; L: number | null }
    pants: { M: number | null; L: number | null }
  }
}

export interface DashboardSnapshot {
  range: DashboardRange
  generatedAt: string
  headline: DashboardHeadline
  metrics: DashboardMetric[]
  salesTrend: DashboardSection<{ date: string; sales: number }>
  recentOrders: DashboardSection<DashboardRecentOrder>
  topProducts: DashboardSection<DashboardTopProduct>
  sourcePerformance: DashboardSection<{ source: string; orders: number; paidValue: number }>
  lowStock: DashboardSection<DashboardLowStockItem>
  abandonedCarts: DashboardSection<AbandonedCartSummary>
  forecast: {
    value: number | null
    sampleOrders: number
    method: string
  }
  priorities: {
    key: 'pending' | 'delivery' | 'stock' | 'carts'
    title: string
    detail: string
    count: number
    to: string
  }[]
}
