import type { D1Database } from '../utils/d1'
import { field } from './customerAccounts.ts'
import { requireShippingRate } from './shipping.ts'

export interface AdminAddressInput {
  address: string
  city: string
  governorate: string
}

export function validateAdminAddress(value: unknown): AdminAddressInput {
  const input = value as Partial<AdminAddressInput> | null
  return {
    address: field(input?.address, 'address', 500),
    city: field(input?.city, 'city', 100),
    governorate: field(input?.governorate, 'governorate', 100),
  }
}

export async function updateCustomerAddress(
  database: D1Database,
  id: string,
  input: AdminAddressInput,
  actorEmail: string,
) {
  const current = await database
    .prepare('SELECT address,city,governorate FROM customers WHERE id=?')
    .bind(id)
    .first<AdminAddressInput>()
  if (!current) throw new Error('CUSTOMER_NOT_FOUND')
  await requireShippingRate(database, input.governorate)
  if (
    current.address === input.address &&
    current.city === input.city &&
    current.governorate === input.governorate
  )
    return input
  const eventId = crypto.randomUUID()
  const changes = await database.batch([
    database
      .prepare(
        `INSERT INTO customer_address_events
      (id,customer_id,previous_address,next_address,actor_email)
      SELECT ?,id,?,?,? FROM customers
      WHERE id=? AND address=? AND city=? AND governorate=?`,
      )
      .bind(
        eventId,
        JSON.stringify(current),
        JSON.stringify(input),
        actorEmail,
        id,
        current.address,
        current.city,
        current.governorate,
      ),
    database
      .prepare(
        `UPDATE customers SET address=?,city=?,governorate=?
      WHERE id=? AND address=? AND city=? AND governorate=?
        AND EXISTS (SELECT 1 FROM customer_address_events WHERE id=?)`,
      )
      .bind(
        input.address,
        input.city,
        input.governorate,
        id,
        current.address,
        current.city,
        current.governorate,
        eventId,
      ),
  ])
  if (changes[0]?.meta?.changes !== 1 || changes[1]?.meta?.changes !== 1)
    throw new Error('ADDRESS_CONFLICT')
  return input
}

interface OrderAddressRow {
  shippingSnapshot: string | null
  fulfillmentStatus: string
  customerName: string
  customerPhone: string
  customerEmail: string | null
  address: string
  city: string
  governorate: string
}

export async function updateOrderAddress(
  database: D1Database,
  id: string,
  input: AdminAddressInput,
  actorEmail: string,
) {
  const current = await database
    .prepare(
      `SELECT o.shipping_snapshot AS shippingSnapshot,
      o.fulfillment_status AS fulfillmentStatus,c.name AS customerName,c.phone AS customerPhone,
      c.email AS customerEmail,c.address,c.city,c.governorate
      FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=?`,
    )
    .bind(id)
    .first<OrderAddressRow>()
  if (!current) throw new Error('ORDER_NOT_FOUND')
  if (
    !['pending', 'confirmed', 'processing', 'shipped', 'out-for-delivery'].includes(
      current.fulfillmentStatus,
    )
  )
    throw new Error('ORDER_ADDRESS_CLOSED')
  let previous: Record<string, unknown> = {}
  try {
    previous = current.shippingSnapshot ? JSON.parse(current.shippingSnapshot) : {}
  } catch {
    /* Legacy snapshot. */
  }
  const oldAddress = {
    address: typeof previous.address === 'string' ? previous.address : current.address,
    city: typeof previous.city === 'string' ? previous.city : current.city,
    governorate:
      typeof previous.governorate === 'string' ? previous.governorate : current.governorate,
  }
  if (input.governorate !== oldAddress.governorate) throw new Error('ORDER_REGION_CHANGE')
  if (input.address === oldAddress.address && input.city === oldAddress.city) return input
  const snapshot = JSON.stringify({
    ...previous,
    name: typeof previous.name === 'string' ? previous.name : current.customerName,
    phone: typeof previous.phone === 'string' ? previous.phone : current.customerPhone,
    email: typeof previous.email === 'string' ? previous.email : current.customerEmail,
    ...input,
  })
  const eventId = crypto.randomUUID()
  const changes = await database.batch([
    database
      .prepare(
        `INSERT INTO order_events
      (id,order_id,event_type,from_value,to_value,actor_email)
      SELECT ?,id,'shipping_address_changed',?,?,? FROM orders
      WHERE id=? AND fulfillment_status=? AND COALESCE(shipping_snapshot,'')=COALESCE(?,'')`,
      )
      .bind(
        eventId,
        JSON.stringify(oldAddress),
        JSON.stringify(input),
        actorEmail,
        id,
        current.fulfillmentStatus,
        current.shippingSnapshot,
      ),
    database
      .prepare(
        `UPDATE orders SET shipping_snapshot=?
      WHERE id=? AND fulfillment_status=? AND COALESCE(shipping_snapshot,'')=COALESCE(?,'')
        AND EXISTS (SELECT 1 FROM order_events WHERE id=?)`,
      )
      .bind(snapshot, id, current.fulfillmentStatus, current.shippingSnapshot, eventId),
  ])
  if (changes[0]?.meta?.changes !== 1 || changes[1]?.meta?.changes !== 1)
    throw new Error('ADDRESS_CONFLICT')
  return input
}
