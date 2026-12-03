import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { createTestD1 } from './helpers/sqliteD1.ts'
import { createStorefrontOrder } from '../server/services/storefrontCheckout.ts'
import { getAdminOrder } from '../server/services/adminOrders.ts'
import { updateCustomerAddress, updateOrderAddress } from '../server/services/adminAddress.ts'
import { transitionOrder } from '../server/services/orderTransitions.ts'

test('customer address edits preserve old labels; open order delivery edits update the label', async () => {
  const { database, sqlite, close } = createTestD1()
  try {
    const folder = new URL('../server/db/migrations/', import.meta.url)
    for (const name of readdirSync(folder)
      .filter((name) => name.endsWith('.sql'))
      .sort())
      sqlite.exec(readFileSync(new URL(name, folder), 'utf8'))
    await createStorefrontOrder(database, {
      requestId: crypto.randomUUID(),
      cartId: crypto.randomUUID(),
      customer: {
        name: 'Address Test',
        phone: '01010000001',
        address: 'Old Street',
        city: 'Nasr City',
        governorate: 'Cairo',
      },
      items: [{ id: 'kht-001', size: 'M', quantity: 1 }],
      shippingGovernorate: 'Cairo',
      paymentMethod: 'cod',
    })
    const row = sqlite.prepare('SELECT id,customer_id AS customerId FROM orders').get() as {
      id: string
      customerId: string
    }
    const original = await getAdminOrder(row.id, database)
    assert.equal(original.order?.shippingAddress.address, 'Old Street')
    await updateCustomerAddress(
      database,
      row.customerId,
      { address: 'New Home', city: 'Maadi', governorate: 'Cairo' },
      'admin@kht.local',
    )
    assert.equal(
      (await getAdminOrder(row.id, database)).order?.shippingAddress.address,
      'Old Street',
    )
    assert.equal(
      (
        sqlite.prepare('SELECT COUNT(*) AS count FROM customer_address_events').get() as {
          count: number
        }
      ).count,
      1,
    )
    await updateOrderAddress(
      database,
      row.id,
      { address: 'New Delivery Street', city: 'Heliopolis', governorate: 'Cairo' },
      'admin@kht.local',
    )
    const detail = await getAdminOrder(row.id, database)
    assert.equal(detail.order?.shippingAddress.address, 'New Delivery Street')
    assert.match(detail.order?.address || '', /Heliopolis/)
    assert.ok(detail.order?.events.some((event) => event.eventType === 'shipping_address_changed'))
    await assert.rejects(
      () =>
        updateOrderAddress(
          database,
          row.id,
          { address: 'Other', city: 'Giza', governorate: 'Giza' },
          'admin@kht.local',
        ),
      /ORDER_REGION_CHANGE/,
    )
    await transitionOrder(database, row.id, 'delivered', 'admin@kht.local')
    await assert.rejects(
      () =>
        updateOrderAddress(
          database,
          row.id,
          { address: 'Too late', city: 'Heliopolis', governorate: 'Cairo' },
          'admin@kht.local',
        ),
      /ORDER_ADDRESS_CLOSED/,
    )
  } finally {
    close()
  }
})
