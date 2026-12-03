import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { createTestD1 } from './helpers/sqliteD1.ts'
import { listCustomers } from '../server/services/adminCustomers.ts'

test('customer filters distinguish delivered purchases, returns and cancellations with pagination', async () => {
  const { database, sqlite, close } = createTestD1()
  try {
    const folder = new URL('../server/db/migrations/', import.meta.url)
    for (const name of readdirSync(folder)
      .filter((name) => name.endsWith('.sql'))
      .sort())
      sqlite.exec(readFileSync(new URL(name, folder), 'utf8'))
    const insertCustomer = sqlite.prepare(`INSERT INTO customers
      (id,name,phone,address,governorate,city) VALUES (?,?,?,'Street','Cairo','Cairo')`)
    for (let i = 0; i < 27; i++)
      insertCustomer.run(`customer-${i}`, `Customer ${i}`, `010${String(i).padStart(8, '0')}`)
    const insertOrder = sqlite.prepare(`INSERT INTO orders
      (id,number,idempotency_key,customer_id,subtotal,shipping,discount,total,
      payment_method,payment_status,fulfillment_status,source,public_reference,shipping_governorate)
      VALUES (?,?,?,?,100,60,0,160,'cod','pending','pending','website',?,'Cairo')`)
    for (const [index, customer] of ['customer-0', 'customer-1', 'customer-2'].entries()) {
      insertOrder.run(
        `order-${index}`,
        `KHT-TEST-${index}`,
        `idem-${index}`,
        customer,
        `KHT-TEST-${index}`,
      )
    }
    sqlite.exec(`UPDATE orders SET fulfillment_status='delivered',payment_status='paid' WHERE id IN ('order-0','order-1');
      UPDATE orders SET fulfillment_status='returned',payment_status='refunded' WHERE id='order-1';
      UPDATE orders SET fulfillment_status='cancelled',payment_status='failed',inventory_restored_at=CURRENT_TIMESTAMP WHERE id='order-2';`)
    const first = await listCustomers(database)
    assert.equal(first.total, 27)
    assert.equal(first.items.length, 25)
    assert.deepEqual(first.summary, { customers: 27, buyers: 1, returners: 1 })
    assert.equal((await listCustomers(database, '', { page: 2 })).items.length, 2)
    assert.deepEqual(
      (await listCustomers(database, '', { purchase: 'purchased' })).items.map((item) => item.id),
      ['customer-0'],
    )
    assert.deepEqual(
      (await listCustomers(database, '', { returns: 'returned' })).items.map((item) => item.id),
      ['customer-1'],
    )
    assert.equal((await listCustomers(database, '', { purchase: 'not-purchased' })).total, 26)
    assert.equal((await listCustomers(database, '01000000001')).items[0]?.id, 'customer-1')
  } finally {
    close()
  }
})
