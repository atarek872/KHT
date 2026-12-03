import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildDashboardSnapshot,
  buildPersistedDashboardSnapshot,
  dashboardDateBounds,
  parseDashboardRange,
} from '../server/services/dashboard.ts'
import { createTestD1 } from './helpers/sqliteD1.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('dashboard validates arbitrary date ranges and includes Cairo calendar days', () => {
  assert.deepEqual(parseDashboardRange('2026-02-01', '2026-11-30'), {
    from: '2026-02-01',
    to: '2026-11-30',
  })
  assert.deepEqual(parseDashboardRange(undefined, undefined, new Date('2026-12-03T12:00:00Z')), {
    from: '2026-11-04',
    to: '2026-12-03',
  })
  for (const [from, to] of [
    ['2026-02-30', '2026-03-01'],
    ['2026-12-03', '2026-12-02'],
    ['2026-01-01', undefined],
    [['2026-01-01'], '2026-01-02'],
  ]) {
    assert.throws(() => parseDashboardRange(from, to), /DASHBOARD_INVALID_RANGE/)
  }
  assert.deepEqual(dashboardDateBounds({ from: '2026-09-05', to: '2026-09-05' }), {
    start: '2026-09-04T21:00:00.000Z',
    end: '2026-09-05T21:00:00.000Z',
  })
  assert.deepEqual(dashboardDateBounds({ from: '2026-12-03', to: '2026-12-03' }), {
    start: '2026-12-02T22:00:00.000Z',
    end: '2026-12-03T22:00:00.000Z',
  })
})

test('dashboard never invents metrics when commerce persistence is unavailable', () => {
  const generatedAt = new Date('2026-09-04T12:00:00.000Z')
  const dashboard = buildDashboardSnapshot({ from: '2026-08-06', to: '2026-09-04' }, generatedAt)

  assert.deepEqual(dashboard.range, { from: '2026-08-06', to: '2026-09-04' })
  assert.equal(dashboard.generatedAt, generatedAt.toISOString())
  assert.equal(dashboard.headline.collected, null)
  assert.equal(dashboard.headline.outstanding, null)
  assert.equal(dashboard.headline.stock.set.M, null)
  assert.equal(dashboard.metrics.length, 16)
  for (const metric of dashboard.metrics) {
    assert.equal(metric.value, null)
    assert.equal(metric.availability, 'unavailable')
  }
  for (const section of [
    dashboard.salesTrend,
    dashboard.recentOrders,
    dashboard.topProducts,
    dashboard.sourcePerformance,
    dashboard.lowStock,
    dashboard.abandonedCarts,
  ]) {
    assert.equal(section.availability, 'unavailable')
    assert.deepEqual(section.items, [])
    assert.ok(section.message)
  }
  assert.equal(dashboard.forecast.value, null)
  assert.deepEqual(dashboard.priorities, [])
})

test('dashboard page uses one aggregate endpoint and includes every required section', () => {
  const page = read('../app/pages/admin/index.vue')

  assert.equal(page.match(/useFetch</g)?.length, 1)
  assert.match(page, /'\/api\/admin\/dashboard'/)
  assert.match(page, /query: computed\(\(\) => selectedRange\.value\)/)
  assert.match(page, /type="date"/)
  assert.match(page, /عرض الفترة/)
  for (const section of [
    'نظرة عامة',
    'اتجاه الطلبات المدفوعة',
    'أحدث الطلبات',
    'المنتجات',
    'مصادر الطلبات',
    'المخزون',
    'السلات المتروكة',
    'أولويات العمل',
  ]) {
    assert.match(page, new RegExp(section, 'i'), section)
  }
  assert.doesNotMatch(page, /<button[^>]*>\s*(اليوم|٧ أيام|٣٠ يومًا)/)
  for (const collection of ['salesTrend', 'recentOrders', 'topProducts', 'lowStock']) {
    assert.match(page, new RegExp(`data\\.${collection}\\.items`), collection)
  }
})

test('dashboard page has loading, error, retry and responsive state contracts', () => {
  const page = read('../app/pages/admin/index.vue')
  const css = read('../app/assets/css/admin.css')

  assert.match(page, /status === 'pending'/)
  assert.match(page, /v-else-if="error"/)
  assert.match(page, /@click="refresh\(\)"/)
  assert.match(page, /DashboardSectionState/)
  assert.match(css, /grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/)
  assert.match(css, /@media \(max-width: 767px\)/)
  assert.match(css, /@media \(min-width: 768px\) and \(max-width: 1279px\)/)
  assert.doesNotMatch(css.slice(css.indexOf('.kht-admin .admin-dashboard')), /gradient/i)
})

test('persisted dashboard reports real COD commerce and inventory data', async () => {
  const { database, sqlite, close } = createTestD1()
  try {
    for (const name of [
      '0001_commerce.sql',
      '0002_products.sql',
      '0003_categories.sql',
      '0004_discounts.sql',
      '0005_abandoned_carts.sql',
      '0006_commerce_safety.sql',
      '0007_production_commerce.sql',
      '0019_cart_recovery_email.sql',
      '0020_recovery_admin_settings.sql',
      '0024_shared_set_inventory.sql',
    ]) {
      sqlite.exec(read(`../server/db/migrations/${name}`))
    }
    sqlite.exec(`
      UPDATE products SET slug='line-01-full-set-black' WHERE id='kht-002';
      UPDATE products SET slug='line-01-oversized-hoodie-black' WHERE id='kht-001';
      UPDATE products SET slug='line-01-wide-leg-pants-black' WHERE id='kht-003';
      INSERT INTO customers (id, name, phone, email, address, governorate, city)
      VALUES ('dashboard-customer', 'Dashboard Customer', '01010000111', NULL, '1 Test Street', 'Cairo', 'Cairo');
      INSERT INTO orders
        (id, number, idempotency_key, customer_id, subtotal, shipping, discount, total,
         payment_method, payment_status, fulfillment_status, source, created_at, public_reference,
         shipping_governorate)
      VALUES
        ('dashboard-paid', 'KHT-DASH-1', 'dash-paid', 'dashboard-customer', 1780, 60, 0, 1840,
         'cod', 'pending', 'pending', 'website', '2026-09-05 09:00:00', 'KHT-DASH-1-REF',
         'Cairo'),
        ('dashboard-pending', 'KHT-DASH-2', 'dash-pending', 'dashboard-customer', 890, 60, 0, 950,
         'cod', 'pending', 'pending', 'phone', '2026-09-05 10:00:00', 'KHT-DASH-2-REF',
         'Cairo');
      UPDATE orders SET payment_status = 'paid', fulfillment_status = 'delivered'
      WHERE id = 'dashboard-paid';
      INSERT INTO order_items
        (id, order_id, variant_id, product_name, variant, sku, quantity, unit_price, total)
      VALUES
        ('dashboard-item-1', 'dashboard-paid', 'kht-001-s', 'The Line Tee', 'Black / S',
         'KHT-001-S', 2, 890, 1780),
        ('dashboard-item-2', 'dashboard-pending', 'kht-001-m', 'The Line Tee', 'Black / M',
         'KHT-001-M', 1, 890, 890);
      INSERT INTO abandoned_carts (id, subtotal, items_count, created_at, last_activity)
      VALUES
        ('dashboard-old-cart', 890, 1, '2026-09-02 09:00:00', '2026-09-02 09:00:00'),
        ('dashboard-new-cart', 890, 1, '2026-09-05 08:00:00', '2026-09-05 08:00:00');
    `)

    const dashboard = await buildPersistedDashboardSnapshot(
      database,
      { from: '2026-09-05', to: '2026-09-05' },
      new Date('2026-09-05T12:00:00.000Z'),
    )
    const metric = (key: string) => dashboard.metrics.find((item) => item.key === key)
    assert.equal(dashboard.headline.collected, 1840)
    assert.equal(dashboard.headline.outstanding, 950)
    assert.deepEqual(dashboard.headline.stock, {
      set: { M: 8, L: 6 },
      hoodie: { M: 11, L: 10 },
      pants: { M: 10, L: 7 },
    })

    assert.deepEqual(
      {
        sales: metric('sales')?.value,
        orders: metric('orders')?.value,
        averageOrderValue: metric('averageOrderValue')?.value,
        itemsSold: metric('itemsSold')?.value,
        returnedPieces: metric('returnedPieces')?.value,
        keptPieces: metric('keptPieces')?.value,
        placedValue: metric('placedValue')?.value,
        awaitingAction: metric('awaitingAction')?.value,
        delivered: metric('delivered')?.value,
      },
      {
        sales: 1840,
        orders: 2,
        averageOrderValue: 1840,
        itemsSold: 2,
        returnedPieces: 0,
        keptPieces: 2,
        placedValue: 2790,
        awaitingAction: 1,
        delivered: 1,
      },
    )
    assert.equal(dashboard.forecast.value, null)
    assert.ok(dashboard.priorities.some((priority) => priority.key === 'pending'))
    assert.equal(metric('lowStock')?.availability, 'available')
    assert.ok(Number(metric('lowStock')?.value) > 0)
    assert.deepEqual(dashboard.salesTrend.items, [{ date: '2026-09-05', sales: 1840 }])
    assert.equal(dashboard.recentOrders.items.length, 2)
    assert.equal(dashboard.recentOrders.items[0]?.number, 'KHT-DASH-2')
    assert.deepEqual(dashboard.topProducts.items[0], {
      productName: 'The Line Tee',
      quantity: 2,
      revenue: 1780,
    })
    assert.ok(dashboard.lowStock.items.length > 0)
    assert.equal(metric('abandonedCarts')?.value, 1)
    assert.deepEqual(
      dashboard.abandonedCarts.items.map((cart) => cart.id),
      ['dashboard-new-cart'],
    )
    assert.deepEqual(dashboard.sourcePerformance.items, [
      { source: 'phone', orders: 1, paidValue: 0 },
      { source: 'website', orders: 1, paidValue: 1840 },
    ])
    for (const section of [
      dashboard.salesTrend,
      dashboard.recentOrders,
      dashboard.topProducts,
      dashboard.lowStock,
    ]) {
      assert.equal(section.availability, 'available')
    }
    sqlite.exec(
      "UPDATE orders SET fulfillment_status='returned',payment_status='refunded' WHERE id='dashboard-paid'",
    )
    const afterReturn = await buildPersistedDashboardSnapshot(
      database,
      { from: '2026-09-05', to: '2026-09-05' },
      new Date('2026-09-05T12:00:00.000Z'),
    )
    assert.equal(afterReturn.metrics.find((item) => item.key === 'returnedPieces')?.value, 2)
    assert.equal(afterReturn.metrics.find((item) => item.key === 'keptPieces')?.value, 0)
    assert.equal(afterReturn.headline.collected, 0)
    assert.equal(afterReturn.headline.outstanding, 950)
    sqlite.exec(`INSERT INTO orders
      (id,number,idempotency_key,customer_id,subtotal,shipping,discount,total,payment_method,
       payment_status,fulfillment_status,source,created_at,public_reference,shipping_governorate)
      VALUES ('older-paid','KHT-DASH-OLD','dash-old','dashboard-customer',100,60,0,160,
        'cod','pending','pending','website','2026-09-01 09:00:00','KHT-DASH-OLD-REF','Cairo');
      UPDATE orders SET payment_status='paid',fulfillment_status='delivered' WHERE id='older-paid';`)
    const withOlderOrder = await buildPersistedDashboardSnapshot(
      database,
      { from: '2026-09-05', to: '2026-09-05' },
      new Date('2026-09-05T12:00:00.000Z'),
    )
    assert.equal(withOlderOrder.headline.collected, 160)
    assert.equal(withOlderOrder.headline.outstanding, 950)
    assert.equal(withOlderOrder.metrics.find((item) => item.key === 'sales')?.value, 0)
    sqlite.exec(`INSERT INTO orders
      (id,number,idempotency_key,customer_id,subtotal,shipping,discount,total,payment_method,
       payment_status,fulfillment_status,source,created_at,public_reference,shipping_governorate)
      VALUES ('cairo-next-day','KHT-DASH-NEXT','dash-next','dashboard-customer',100,60,0,160,
        'cod','pending','pending','website','2026-09-05 22:30:00','KHT-DASH-NEXT-REF','Cairo');
      UPDATE orders SET payment_status='paid',fulfillment_status='delivered' WHERE id='cairo-next-day';`)
    sqlite.exec(`INSERT INTO abandoned_carts (id,subtotal,items_count,created_at,last_activity)
      VALUES ('cairo-next-cart',500,1,'2026-09-05 22:30:00','2026-09-05 22:30:00')`)
    const selectedDay = await buildPersistedDashboardSnapshot(
      database,
      { from: '2026-09-05', to: '2026-09-05' },
      new Date('2026-09-06T12:00:00Z'),
    )
    const nextDay = await buildPersistedDashboardSnapshot(
      database,
      { from: '2026-09-06', to: '2026-09-06' },
      new Date('2026-09-06T12:00:00Z'),
    )
    assert.equal(selectedDay.metrics.find((item) => item.key === 'orders')?.value, 2)
    assert.equal(nextDay.metrics.find((item) => item.key === 'orders')?.value, 1)
    assert.deepEqual(nextDay.salesTrend.items, [{ date: '2026-09-06', sales: 160 }])
    assert.deepEqual(
      selectedDay.abandonedCarts.items.map((item) => item.id),
      ['dashboard-new-cart'],
    )
    assert.deepEqual(
      nextDay.abandonedCarts.items.map((item) => item.id),
      ['cairo-next-cart'],
    )
  } finally {
    close()
  }
})

test('dashboard forecast requires three paid orders on distinct days and explains the projection', async () => {
  const { database, sqlite, close } = createTestD1()
  try {
    for (const name of [
      '0001_commerce.sql',
      '0002_products.sql',
      '0003_categories.sql',
      '0004_discounts.sql',
      '0005_abandoned_carts.sql',
      '0006_commerce_safety.sql',
      '0007_production_commerce.sql',
      '0019_cart_recovery_email.sql',
      '0020_recovery_admin_settings.sql',
      '0024_shared_set_inventory.sql',
    ]) {
      sqlite.exec(read(`../server/db/migrations/${name}`))
    }
    sqlite.exec(`INSERT INTO customers (id, name, phone, address, governorate, city)
      VALUES ('forecast-customer', 'Test', '01010000112', 'Street', 'Cairo', 'Cairo');`)
    for (const [index, day] of ['01', '03', '05'].entries()) {
      sqlite.exec(`INSERT INTO orders (id, number, idempotency_key, customer_id, subtotal, shipping, discount, total, payment_method, payment_status, fulfillment_status, source, created_at, public_reference, shipping_governorate)
        VALUES ('forecast-${index}', 'KHT-F-${index}', 'f-${index}', 'forecast-customer', 900, 60, 0, 960, 'cod', 'pending', 'pending', 'website', '2026-09-${day} 09:00:00', 'KHT-F-${index}-REF', 'Cairo');
        UPDATE orders SET payment_status='paid', fulfillment_status='delivered' WHERE id='forecast-${index}';`)
    }
    const dashboard = await buildPersistedDashboardSnapshot(
      database,
      { from: '2026-09-01', to: '2026-09-07' },
      new Date('2026-09-08T00:00:00.000Z'),
    )
    assert.equal(dashboard.forecast.value, 2880)
    assert.equal(dashboard.forecast.sampleOrders, 3)
    assert.match(dashboard.forecast.method, /٧ أيام/)
    assert.equal(
      dashboard.priorities.some((priority) => priority.key === 'pending'),
      false,
    )
  } finally {
    close()
  }
})
