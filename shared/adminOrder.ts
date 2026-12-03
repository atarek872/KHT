import type { CampaignAttribution } from './campaignAttribution.ts'

export type OrderPaymentMethod = 'cod'
export type OrderPaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded'
export type OrderFulfillmentStatus =
  | 'pending'
  | 'confirmed'
  | 'processing'
  | 'shipped'
  | 'out-for-delivery'
  | 'delivered'
  | 'cancelled'
  | 'returned'
export const ORDER_FULFILLMENT_STATUSES: OrderFulfillmentStatus[] = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'out-for-delivery',
  'delivered',
  'cancelled',
  'returned',
]
export type OrderSource =
  'website' | 'instagram' | 'facebook' | 'tiktok' | 'whatsapp' | 'phone' | 'admin' | 'other'
export const ORDER_SOURCES: OrderSource[] = [
  'website',
  'instagram',
  'facebook',
  'tiktok',
  'whatsapp',
  'phone',
  'admin',
  'other',
]

export interface AdminOrderCapabilities {
  search: boolean
  statusFilter: boolean
  paymentMethodFilter: boolean
  sourceFilter: boolean
  dateFilter: boolean
  statusTransitions: boolean
}

export interface AdminOrderSummary {
  id: string
  number: string
  customerName: string
  customerPhone: string
  total: number
  paymentMethod: OrderPaymentMethod
  paymentStatus: OrderPaymentStatus
  fulfillmentStatus: OrderFulfillmentStatus
  source: OrderSource
  createdAt: string
  canDelete: boolean
  deleteBlockReason: string
}

export interface AdminOrderLine {
  id: string
  productName: string
  variant: string
  quantity: number
  unitPrice: number
  total: number
  components?: AdminOrderComponent[]
}

export interface AdminOrderComponent {
  variantId: string
  productId: string
  productName: string
  size: string
  color: string
  quantity: number
}

export interface AdminOrderComponentOption {
  id: string
  productId: string
  size: string
  color: string
  stock: number
}

export interface OrderEvent {
  id: string
  eventType: string
  fromValue?: string
  toValue?: string
  note?: string
  actorEmail: string
  createdAt: string
}

export interface AdminOrderDetail extends AdminOrderSummary {
  publicReference?: string
  attribution?: CampaignAttribution | null
  metaDeliveryStatus?: string | null
  ga4DeliveryStatus?: string | null
  customerEmail?: string
  address: string
  shippingAddress: { address: string; city: string; governorate: string }
  notes?: string
  subtotal: number
  shipping: number
  discount: number
  manualDiscountPercent?: number | null
  discountCode?: string
  lines: AdminOrderLine[]
  componentOptions?: AdminOrderComponentOption[]
  events: OrderEvent[]
  allowedFulfillmentTransitions: OrderFulfillmentStatus[]
  canRestockReturned: boolean
}

export interface AdminOrderListResponse {
  availability: 'available' | 'empty' | 'unavailable'
  message: string
  capabilities: AdminOrderCapabilities
  items: AdminOrderSummary[]
  total: number
  page: number
  pageSize: number
  statusCounts: Record<OrderFulfillmentStatus, number>
  inventory: AdminOrderInventoryRow[]
}

export interface AdminOrderInventoryRow {
  id: string
  productName: string
  category: string
  size: string
  color: string
  stock: number
  pendingQuantity: number
  openQuantity: number
}

export interface AdminOrderFilters {
  status?: OrderFulfillmentStatus
  q?: string
  page?: number
}

export interface AdminOrderDetailResponse {
  availability: 'available' | 'unavailable' | 'not-found'
  message: string
  capabilities: AdminOrderCapabilities
  order: AdminOrderDetail | null
}
