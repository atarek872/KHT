import type { AdminOrderSummary } from './adminOrder'

export interface AdminCustomerSummary {
  id: string
  name: string
  phone: string
  email?: string
  ordersCount: number
  purchasedOrders: number
  returnedOrders: number
  returnedExchanges: number
  totalSpent: number
  lastOrderAt?: string
}

export type CustomerPurchaseFilter = 'all' | 'purchased' | 'not-purchased'
export type CustomerReturnFilter = 'all' | 'returned' | 'not-returned'

export interface AdminCustomerListResponse {
  items: AdminCustomerSummary[]
  total: number
  page: number
  pageSize: number
  summary: { customers: number; buyers: number; returners: number }
}

export interface AdminCustomerDetail extends AdminCustomerSummary {
  address: string
  governorate: string
  city: string
  createdAt: string
  orders: AdminOrderSummary[]
}

export interface CustomerSearchResult {
  id: string
  name: string
  phone: string
  email?: string
  address: string
  governorate: string
  city: string
}
