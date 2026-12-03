import type { AdminOrderDetail, OrderSource } from '../../shared/adminOrder'
import type {
  CreateOrderInput,
  CreateOrderResources,
  OrderVariantOption,
  ShippingOption,
} from '../../shared/createOrder'
import type { D1Database } from '../utils/d1'
import { assertAvailableStock, calculateOrderTotal, groupOrderLines } from '../../shared/order.ts'
import { getAdminOrder } from './adminOrders.ts'
import { quoteDiscount } from './discounts.ts'
import { listShippingZones, requireShippingRate } from './shipping.ts'
import { resolveCustomerDiscountCode } from './welcomeOffer.ts'
import { sanitizeCampaignAttribution } from '../../shared/campaignAttribution.ts'
import { enqueueMetaStatement, purchaseMetaEvent, type MetaRequestContext } from './metaCapi.ts'
import {
  enqueueGa4Statement,
  ga4ClientId,
  ga4SessionId,
  purchaseGa4Payload,
} from './ga4Purchase.ts'
import { normalizeAdminPhone, normalizeEgyptianPhone } from '../../shared/orderPhone.ts'
import { normalizeCheckoutPhone } from '../../shared/checkoutSteps.ts'
import { getActiveStorePromotion } from './promotions.ts'
export { normalizeAdminPhone, normalizeEgyptianPhone } from '../../shared/orderPhone.ts'

const sources: OrderSource[] = [
  'website',
  'instagram',
  'facebook',
  'tiktok',
  'whatsapp',
  'phone',
  'admin',
  'other',
]

export function prepareOrder(
  input: CreateOrderInput,
  variants: OrderVariantOption[],
  shipping: ShippingOption,
  options: { allowInternationalPhone?: boolean } = {},
) {
  if (!input.requestId || input.requestId.length > 100) throw new Error('Invalid order request.')
  if (
    !input.customer.name.trim() ||
    !input.customer.phone.trim() ||
    !input.customer.address.trim()
  ) {
    throw new Error('Customer name, phone and address are required.')
  }
  if (options.allowInternationalPhone)
    normalizeAdminPhone(input.customer.phone, input.customer.phoneCountry || 'EG')
  else if (!normalizeCheckoutPhone(input.customer.phone))
    normalizeEgyptianPhone(input.customer.phone)
  if (!input.customer.governorate.trim() || !input.customer.city.trim()) {
    throw new Error('Governorate and city are required.')
  }
  if (input.paymentMethod !== 'cod') throw new Error('Only COD is supported for manual orders.')
  if (!sources.includes(input.source)) throw new Error('Choose a valid order source.')
  if (shipping.governorate !== input.shippingGovernorate)
    throw new Error('Shipping zone is unavailable.')

  const grouped = groupOrderLines(
    input.items.map((item) => ({ key: item.variantId, quantity: item.quantity })),
    20,
  )
  const lines = [...grouped].map(([variantId, quantity]) => {
    const variant = variants.find((item) => item.id === variantId)
    if (!variant) throw new Error('A selected variant is unavailable.')
    assertAvailableStock(quantity, variant.stock)
    return { variant, quantity, total: variant.unitPrice * quantity }
  })
  const subtotal = lines.reduce((sum, line) => sum + line.total, 0)
  return {
    lines,
    subtotal,
    shipping: shipping.rate,
    discount: 0,
    total: calculateOrderTotal(subtotal, 0, shipping.rate),
  }
}

export async function getCreateOrderResources(database: D1Database): Promise<CreateOrderResources> {
  const [variantsResult, shipping] = await Promise.all([
    database
      .prepare(
        `SELECT v.id, v.product_id AS productId, p.code AS productCode,
      p.category AS productCategory,
      v.product_name AS productName, v.sku, v.size, v.color,
      v.unit_price AS unitPrice, v.stock FROM inventory_variants v
      JOIN products p ON p.id=v.product_id WHERE v.active = 1 ORDER BY v.product_name, v.size`,
      )
      .all<OrderVariantOption>(),
    listShippingZones(database, true),
  ])
  return {
    variants: variantsResult.results || [],
    shipping,
    paymentMethods: [{ value: 'cod', label: 'Cash on delivery' }],
    sources,
  }
}

interface OrderPricingOptions {
  userId?: string | null
  automaticWelcome?: boolean
  allowInternationalPhone?: boolean
  allowManualDiscount?: boolean
}

export async function quoteOrder(
  database: D1Database,
  input: CreateOrderInput,
  options: OrderPricingOptions = {},
) {
  const resources = await getCreateOrderResources(database)
  const zone = await requireShippingRate(database, input.shippingGovernorate)
  const promotion = options.allowManualDiscount
    ? { freeShipping: false }
    : await getActiveStorePromotion(database)
  const priced = prepareOrder(
    input,
    resources.variants,
    promotion.freeShipping ? { ...zone, rate: 0 } : zone,
    options,
  )
  const bundleComponents = await database
    .prepare(
      `SELECT bundle_variant_id AS bundleVariantId,
    component_variant_id AS componentVariantId, quantity
    FROM inventory_bundle_components`,
    )
    .all<{
      bundleVariantId: string
      componentVariantId: string
      quantity: number
    }>()
  const componentsByBundle = new Map<string, { variantId: string; quantity: number }[]>()
  for (const component of bundleComponents.results || []) {
    const parts = componentsByBundle.get(component.bundleVariantId) || []
    parts.push({ variantId: component.componentVariantId, quantity: component.quantity })
    componentsByBundle.set(component.bundleVariantId, parts)
  }
  const requiredStock = new Map<string, number>()
  for (const line of priced.lines) {
    const parts = componentsByBundle.get(line.variant.id) || [
      { variantId: line.variant.id, quantity: 1 },
    ]
    for (const part of parts)
      requiredStock.set(
        part.variantId,
        (requiredStock.get(part.variantId) || 0) + line.quantity * part.quantity,
      )
  }
  for (const [variantId, quantity] of requiredStock) {
    const available = resources.variants.find((variant) => variant.id === variantId)?.stock || 0
    if (quantity > available)
      throw new Error(
        'The selected set and separate pieces exceed available stock. Adjust quantities before continuing.',
      )
  }
  if (input.manualDiscountPercent != null) {
    if (!options.allowManualDiscount)
      throw new Error('Manual discounts are available to admins only.')
    if (input.couponCode?.trim()) throw new Error('Choose a coupon or a manual discount, not both.')
    if (
      !Number.isInteger(input.manualDiscountPercent) ||
      input.manualDiscountPercent < 1 ||
      input.manualDiscountPercent > 100
    )
      throw new Error('Manual discount must be a whole percentage from 1 to 100.')
    const discount = Math.floor((priced.subtotal * input.manualDiscountPercent) / 100)
    return {
      ...priced,
      discount,
      total: calculateOrderTotal(priced.subtotal, discount, priced.shipping),
      couponCode: undefined,
      discountId: undefined,
      manualDiscountPercent: input.manualDiscountPercent,
    }
  }
  const discountCode = await resolveCustomerDiscountCode(database, {
    userId: options.userId,
    requestedCode: input.couponCode,
    automaticWelcome: options.automaticWelcome,
  })
  const coupon = await quoteDiscount(database, priced.subtotal, discountCode)
  return {
    ...priced,
    discount: coupon.discount,
    total: calculateOrderTotal(priced.subtotal, coupon.discount, priced.shipping),
    couponCode: coupon.coupon?.code,
    discountId: coupon.coupon?.id,
    manualDiscountPercent: undefined,
  }
}

interface DurableOrderOptions {
  cartId?: string
  cartVersion?: number
  userId?: string | null
  expectedTotal?: number
  actorEmail?: string
  automaticWelcome?: boolean
  metaContext?: MetaRequestContext
  allowInternationalPhone?: boolean
  allowManualDiscount?: boolean
}

export async function createDurableOrder(
  database: D1Database,
  input: CreateOrderInput,
  options: DurableOrderOptions = {},
): Promise<{ order: AdminOrderDetail; publicReference: string }> {
  if (options.cartId && !options.cartId.match(/^[a-f0-9-]{20,80}$/i)) {
    throw new Error('Invalid cart identifier.')
  }
  const duplicate = await database
    .prepare(
      `SELECT id, public_reference AS publicReference
    FROM orders WHERE idempotency_key = ?`,
    )
    .bind(input.requestId)
    .first<{ id: string; publicReference: string }>()
  if (duplicate) {
    const existing = await getAdminOrder(duplicate.id, database)
    if (existing.order) return { order: existing.order, publicReference: duplicate.publicReference }
    throw new Error('DUPLICATE_ORDER_REQUEST')
  }
  const priced = await quoteOrder(database, input, {
    userId: options.userId,
    automaticWelcome: options.automaticWelcome ?? Boolean(options.userId),
    allowInternationalPhone: options.allowInternationalPhone,
    allowManualDiscount: options.allowManualDiscount,
  })
  if (options.expectedTotal !== undefined && options.expectedTotal !== priced.total) {
    throw new Error('Prices changed. Review your bag and total before placing your order.')
  }
  const phoneNormalized = options.allowInternationalPhone
    ? normalizeAdminPhone(input.customer.phone, input.customer.phoneCountry || 'EG')
    : normalizeCheckoutPhone(input.customer.phone)?.replace(/^\+/, '') ||
      normalizeEgyptianPhone(input.customer.phone)
  const customerPhone = phoneNormalized.startsWith('1')
    ? `+${phoneNormalized}`
    : input.customer.phone.trim()
  const existingCustomer = input.customer.id
    ? await database
        .prepare('SELECT id FROM customers WHERE id = ?')
        .bind(input.customer.id)
        .first<{ id: string }>()
    : await database
        .prepare('SELECT id FROM customers WHERE phone_normalized = ?')
        .bind(phoneNormalized)
        .first<{ id: string }>()
  const customerId = existingCustomer?.id || crypto.randomUUID()
  const orderId = crypto.randomUUID()
  const orderNumber = `KHT-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`
  const publicReference = `KHT-${crypto.randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase()}`
  const createdAt = new Date().toISOString()
  const createdEventId = crypto.randomUUID()
  const campaignAttribution = sanitizeCampaignAttribution(input.attribution)
  const metaEvent = options.metaContext
    ? await purchaseMetaEvent({
        reference: publicReference,
        createdAt,
        lines: priced.lines,
        subtotal: priced.subtotal,
        discount: priced.discount,
        customer: input.customer,
        context: options.metaContext,
        attribution: campaignAttribution,
      })
    : null
  const ga4Payload = options.metaContext
    ? purchaseGa4Payload({
        reference: publicReference,
        createdAt,
        clientId: ga4ClientId(options.metaContext.gaCookie, publicReference),
        sessionId: ga4SessionId(options.metaContext.gaSessionCookie),
        lines: priced.lines,
        subtotal: priced.subtotal,
        discount: priced.discount,
        shipping: priced.shipping,
        couponCode: priced.couponCode,
        debug: options.metaContext.ga4Debug,
      })
    : null
  const customerStatement =
    existingCustomer && options.cartVersion !== undefined
      ? database.prepare('SELECT 1 FROM customers WHERE id = ?').bind(customerId)
      : existingCustomer
        ? database
            .prepare(
              `UPDATE customers SET name = ?, phone = ?, phone_normalized = ?, email = ?,
      address = ?, governorate = ?, city = ? WHERE id = ?`,
            )
            .bind(
              input.customer.name.trim(),
              customerPhone,
              phoneNormalized,
              input.customer.email?.trim() || null,
              input.customer.address.trim(),
              input.customer.governorate.trim(),
              input.customer.city.trim(),
              customerId,
            )
        : database
            .prepare(
              `INSERT INTO customers
      (id, name, phone, phone_normalized, email, address, governorate, city)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              customerId,
              input.customer.name.trim(),
              customerPhone,
              phoneNormalized,
              input.customer.email?.trim() || null,
              input.customer.address.trim(),
              input.customer.governorate.trim(),
              input.customer.city.trim(),
            )
  const orderStatement =
    options.cartVersion === undefined
      ? database
          .prepare(
            `INSERT INTO orders
      (id, number, public_reference, idempotency_key, customer_id, subtotal, shipping,
       shipping_governorate, discount, total, payment_method, source, notes, created_at,
       discount_id, discount_code, manual_discount_percent, campaign_attribution, attribution_source,
       attribution_campaign_id, attribution_adset_id, attribution_ad_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cod', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            orderId,
            orderNumber,
            publicReference,
            input.requestId,
            customerId,
            priced.subtotal,
            priced.shipping,
            input.shippingGovernorate,
            priced.discount,
            priced.total,
            input.source,
            input.notes?.trim() || null,
            createdAt,
            priced.discountId || null,
            priced.couponCode || null,
            priced.manualDiscountPercent || null,
            campaignAttribution ? JSON.stringify(campaignAttribution) : null,
            campaignAttribution?.source || null,
            campaignAttribution?.campaignId || null,
            campaignAttribution?.adsetId || null,
            campaignAttribution?.adId || null,
          )
      : database
          .prepare(
            `INSERT INTO orders
      (id, number, public_reference, idempotency_key, customer_id, subtotal, shipping,
       shipping_governorate, discount, total, payment_method, source, notes, created_at,
       discount_id, discount_code, manual_discount_percent, user_id, cart_id, cart_version, shipping_snapshot,
       campaign_attribution, attribution_source, attribution_campaign_id,
       attribution_adset_id, attribution_ad_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cod', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            orderId,
            orderNumber,
            publicReference,
            input.requestId,
            customerId,
            priced.subtotal,
            priced.shipping,
            input.shippingGovernorate,
            priced.discount,
            priced.total,
            input.source,
            input.notes?.trim() || null,
            createdAt,
            priced.discountId || null,
            priced.couponCode || null,
            priced.manualDiscountPercent || null,
            options.userId || null,
            options.cartId || null,
            options.cartVersion,
            JSON.stringify({
              name: input.customer.name.trim(),
              phone: customerPhone,
              email: input.customer.email?.trim() || null,
              address: input.customer.address.trim(),
              city: input.customer.city.trim(),
              governorate: input.customer.governorate.trim(),
            }),
            campaignAttribution ? JSON.stringify(campaignAttribution) : null,
            campaignAttribution?.source || null,
            campaignAttribution?.campaignId || null,
            campaignAttribution?.adsetId || null,
            campaignAttribution?.adId || null,
          )
  const statements = [
    customerStatement,
    orderStatement,
    ...priced.lines.map((line) =>
      database
        .prepare(
          `INSERT INTO order_items
      (id, order_id, variant_id, product_name, variant, sku, quantity, unit_price, total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          orderId,
          line.variant.id,
          line.variant.productName,
          `${line.variant.color} / ${line.variant.size}`,
          line.variant.sku,
          line.quantity,
          line.variant.unitPrice,
          line.total,
        ),
    ),
    database
      .prepare(
        `INSERT INTO order_events
      (id, order_id, event_type, to_value, note, actor_email, created_at)
      VALUES (?, ?, 'created', 'pending', ?, ?, ?)`,
      )
      .bind(
        createdEventId,
        orderId,
        priced.manualDiscountPercent ? `Manual discount ${priced.manualDiscountPercent}%` : null,
        options.actorEmail || 'system@kht.local',
        createdAt,
      ),
    ...(metaEvent ? [enqueueMetaStatement(database, metaEvent)] : []),
    ...(ga4Payload ? [enqueueGa4Statement(database, publicReference, ga4Payload)] : []),
  ]
  if (options.cartId) {
    const cartEventId = crypto.randomUUID()
    statements.push(
      database
        .prepare(
          `INSERT INTO abandoned_cart_events
      (id, cart_id, from_state, to_state, actor_email, note, created_at)
      SELECT ?, id, recovery_state, 'converted', ?, 'Checkout completed', ?
      FROM abandoned_carts WHERE id = ? AND state = 'active'`,
        )
        .bind(cartEventId, options.actorEmail || 'system@kht.local', createdAt, options.cartId),
    )
    statements.push(
      database
        .prepare(
          `UPDATE abandoned_carts SET state = 'converted',
      recovery_state = 'converted', recovered_order_id = ?, recovered_at = ?,
      last_activity = ? WHERE id = ? AND EXISTS
      (SELECT 1 FROM abandoned_cart_events WHERE id = ?)`,
        )
        .bind(orderId, createdAt, createdAt, options.cartId, cartEventId),
    )
  }
  await database.batch(statements)
  const order: AdminOrderDetail = {
    id: orderId,
    number: orderNumber,
    customerName: input.customer.name.trim(),
    customerPhone,
    customerEmail: input.customer.email?.trim() || undefined,
    shippingAddress: {
      address: input.customer.address.trim(),
      city: input.customer.city.trim(),
      governorate: input.customer.governorate.trim(),
    },
    address: `${input.customer.address.trim()}, ${input.customer.city}, ${input.customer.governorate}`,
    subtotal: priced.subtotal,
    shipping: priced.shipping,
    discount: priced.discount,
    total: priced.total,
    discountCode: priced.couponCode,
    manualDiscountPercent: priced.manualDiscountPercent,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    fulfillmentStatus: 'pending',
    source: input.source,
    notes: input.notes?.trim() || undefined,
    createdAt,
    lines: priced.lines.map((line) => ({
      id: line.variant.id,
      productName: line.variant.productName,
      variant: `${line.variant.color} / ${line.variant.size}`,
      quantity: line.quantity,
      unitPrice: line.variant.unitPrice,
      total: line.total,
    })),
    events: [
      {
        id: createdEventId,
        eventType: 'created',
        toValue: 'pending',
        note: priced.manualDiscountPercent
          ? `Manual discount ${priced.manualDiscountPercent}%`
          : undefined,
        actorEmail: options.actorEmail || 'system@kht.local',
        createdAt,
      },
    ],
    allowedFulfillmentTransitions: ['confirmed', 'cancelled'],
    canRestockReturned: false,
    canDelete: false,
    deleteBlockReason: 'Cancel this order before deleting it.',
  }
  return { order, publicReference }
}

export async function createOrder(
  database: D1Database,
  input: CreateOrderInput,
  context?: DurableOrderOptions,
): Promise<AdminOrderDetail> {
  return (await createDurableOrder(database, input, context)).order
}
