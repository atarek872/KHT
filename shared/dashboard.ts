import type { AbandonedCartSummary } from './abandonedCart'
import type { OrderFulfillmentStatus, OrderPaymentStatus } from './adminOrder'

export type DashboardRange = 'today' | '7d' | '30d'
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
