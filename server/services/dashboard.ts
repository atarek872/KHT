import type {
  DashboardLowStockItem,
  DashboardHeadline,
  DashboardMetric,
  DashboardRange,
  DashboardRecentOrder,
  DashboardSnapshot,
  DashboardTopProduct,
} from '../../shared/dashboard'
import { defaultDashboardRange, isDashboardDate } from '../../shared/dashboard.ts'
import type { D1Database } from '../utils/d1'
import { getAbandonedCartMetrics, listAbandonedCarts } from './abandonedCarts.ts'
import { lowStockThreshold } from './inventory.ts'

export function parseDashboardRange(from: unknown, to: unknown, now = new Date()): DashboardRange {
  if (from === undefined && to === undefined) return defaultDashboardRange(now)
  if (!isDashboardDate(from) || !isDashboardDate(to) || from > to)
    throw new Error('DASHBOARD_INVALID_RANGE')
  return { from, to }
}

const cairoDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
function dateInCairo(timestamp: number): string {
  const parts = cairoDateFormatter.formatToParts(new Date(timestamp))
  const value = (key: string) => parts.find((part) => part.type === key)?.value || ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

function cairoMidnight(day: string): string {
  const utcMidnight = Date.parse(`${day}T00:00:00Z`)
  let low = utcMidnight - 36 * 3600000
  let high = utcMidnight + 36 * 3600000
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (dateInCairo(middle) >= day) high = middle
    else low = middle + 1
  }
  return new Date(low).toISOString()
}

export function dashboardDateBounds(range: DashboardRange): { start: string; end: string } {
  const nextDay = new Date(Date.parse(`${range.to}T00:00:00Z`) + 86400000)
    .toISOString()
    .slice(0, 10)
  return { start: cairoMidnight(range.from), end: cairoMidnight(nextDay) }
}

export function buildDashboardSnapshot(
  range: DashboardRange,
  generatedAt = new Date(),
): DashboardSnapshot {
  const unavailable = (
    key: DashboardMetric['key'],
    label: string,
    format: DashboardMetric['format'] = 'number',
  ): DashboardMetric => ({
    key,
    label,
    format,
    value: null,
    availability: 'unavailable',
    note: 'Requires persistent commerce data.',
  })

  return {
    range,
    generatedAt: generatedAt.toISOString(),
    headline: {
      collected: null,
      outstanding: null,
      stock: {
        set: { M: null, L: null },
        hoodie: { M: null, L: null },
        pants: { M: null, L: null },
      },
    },
    metrics: [
      unavailable('sales', 'قيمة الطلبات المدفوعة', 'currency'),
      unavailable('placedValue', 'قيمة الطلبات المسجلة', 'currency'),
      unavailable('orders', 'عدد الطلبات'),
      unavailable('paidOrders', 'طلبات مدفوعة'),
      unavailable('averageOrderValue', 'متوسط الطلب المدفوع', 'currency'),
      unavailable('itemsSold', 'قطع في طلبات مدفوعة'),
      unavailable('returnedPieces', 'قطع استُرجعت'),
      unavailable('keptPieces', 'قطع سُلّمت ولم تُرجع'),
      unavailable('awaitingAction', 'طلبات تحتاج تأكيدًا'),
      unavailable('onDelivery', 'طلبات في طريقها للعميل'),
      unavailable('delivered', 'طلبات تم تسليمها'),
      unavailable('cancelled', 'طلبات ملغاة'),
      unavailable('lowStock', 'مقاسات قليلة المخزون'),
      unavailable('abandonedCarts', 'سلات متروكة'),
      unavailable('recoveredCarts', 'سلات تم استعادتها'),
      unavailable('recoveredRevenue', 'قيمة الاستعادة', 'currency'),
    ],
    salesTrend: {
      availability: 'unavailable',
      message: 'سجل التحصيل غير متاح حاليًا.',
      items: [],
    },
    recentOrders: {
      availability: 'unavailable',
      message: 'الطلبات الأخيرة غير متاحة حاليًا.',
      items: [],
    },
    topProducts: {
      availability: 'unavailable',
      message: 'أداء المنتجات غير متاح حاليًا.',
      items: [],
    },
    sourcePerformance: {
      availability: 'unavailable',
      message: 'مصادر الطلبات غير متاحة حاليًا.',
      items: [],
    },
    lowStock: {
      availability: 'unavailable',
      message: 'بيانات المخزون غير متاحة حاليًا.',
      items: [],
    },
    abandonedCarts: {
      availability: 'unavailable',
      message: 'بيانات السلات المتروكة غير متاحة حاليًا.',
      items: [],
    },
    forecast: { value: null, sampleOrders: 0, method: 'لا تتوفر بيانات كافية للتقدير.' },
    priorities: [],
  }
}

export async function buildPersistedDashboardSnapshot(
  database: D1Database,
  range: DashboardRange,
  now = new Date(),
): Promise<DashboardSnapshot> {
  const snapshot = buildDashboardSnapshot(range, now)
  const { start, end } = dashboardDateBounds(range)
  const [headlineMoney, headlineStock] = await Promise.all([
    database
      .prepare(
        `SELECT
      COALESCE(SUM(CASE WHEN fulfillment_status='delivered' AND payment_status='paid'
        THEN total ELSE 0 END),0) AS collected,
      COALESCE(SUM(CASE WHEN fulfillment_status IN
        ('pending','confirmed','processing','shipped','out-for-delivery')
        THEN total ELSE 0 END),0) AS outstanding
      FROM orders`,
      )
      .first<{ collected: number; outstanding: number }>(),
    database
      .prepare(
        `SELECT p.slug,v.size,v.stock FROM inventory_variants v
      JOIN products p ON p.id=v.product_id
      WHERE p.slug IN ('line-01-full-set-black','line-01-oversized-hoodie-black',
        'line-01-wide-leg-pants-black') AND v.size IN ('M','L')`,
      )
      .all<{ slug: string; size: 'M' | 'L'; stock: number }>(),
  ])
  const stockRows = headlineStock.results || []
  const count = (slug: string, size: 'M' | 'L') => {
    const row = stockRows.find((item) => item.slug === slug && item.size === size)
    return row ? Number(row.stock) : null
  }
  const hoodie = {
    M: count('line-01-oversized-hoodie-black', 'M'),
    L: count('line-01-oversized-hoodie-black', 'L'),
  }
  const pants = {
    M: count('line-01-wide-leg-pants-black', 'M'),
    L: count('line-01-wide-leg-pants-black', 'L'),
  }
  const setCount = (size: 'M' | 'L'): number | null => {
    const bundleStock = count('line-01-full-set-black', size)
    if (bundleStock === null || hoodie[size] === null || pants[size] === null) return null
    return Math.min(bundleStock, hoodie[size], pants[size])
  }
  snapshot.headline = {
    collected: Number(headlineMoney?.collected || 0),
    outstanding: Number(headlineMoney?.outstanding || 0),
    stock: { set: { M: setCount('M'), L: setCount('L') }, hoodie, pants },
  } satisfies DashboardHeadline
  const [
    commerce,
    itemsSold,
    returnPieces,
    salesTrend,
    recentOrders,
    topProducts,
    sourcePerformance,
    lowStock,
    lowStockCount,
    recoveryMetrics,
    carts,
  ] = await Promise.all([
    database
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN payment_status = 'paid'
            AND fulfillment_status NOT IN ('cancelled', 'returned') THEN total ELSE 0 END), 0) AS sales,
          COALESCE(SUM(CASE WHEN fulfillment_status NOT IN ('cancelled', 'returned') THEN total ELSE 0 END), 0) AS placedValue,
          COUNT(*) AS orderCount,
          SUM(CASE WHEN payment_status = 'paid' AND fulfillment_status NOT IN ('cancelled', 'returned') THEN 1 ELSE 0 END) AS paidOrders,
          SUM(CASE WHEN fulfillment_status = 'pending' THEN 1 ELSE 0 END) AS awaitingAction,
          SUM(CASE WHEN fulfillment_status IN ('shipped', 'out-for-delivery') THEN 1 ELSE 0 END) AS onDelivery,
          SUM(CASE WHEN fulfillment_status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
          SUM(CASE WHEN fulfillment_status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
          COALESCE(AVG(CASE WHEN payment_status = 'paid'
            AND fulfillment_status NOT IN ('cancelled', 'returned') THEN total END), 0) AS averageOrderValue
        FROM orders WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)`,
      )
      .bind(start, end)
      .first<{
        sales: number
        placedValue: number
        orderCount: number
        paidOrders: number
        awaitingAction: number
        onDelivery: number
        delivered: number
        cancelled: number
        averageOrderValue: number
      }>(),
    database
      .prepare(
        `SELECT COALESCE(SUM(oi.quantity), 0) AS value
        FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE datetime(o.created_at) >= datetime(?) AND datetime(o.created_at) < datetime(?)
          AND o.payment_status = 'paid'
          AND o.fulfillment_status NOT IN ('cancelled', 'returned')`,
      )
      .bind(start, end)
      .first<{ value: number }>(),
    database
      .prepare(
        `SELECT
      (SELECT COALESCE(SUM(COALESCE((SELECT SUM(c.quantity) FROM order_item_components c
          WHERE c.order_item_id=i.id),i.quantity)),0) FROM order_items i
        JOIN orders o ON o.id=i.order_id
        WHERE datetime(o.created_at)>=datetime(?) AND datetime(o.created_at)<datetime(?)
          AND o.fulfillment_status='returned')
      + (SELECT COALESCE(SUM(x.quantity),0) FROM order_component_exchanges x
        JOIN orders o ON o.id=x.order_id
        WHERE datetime(o.created_at)>=datetime(?) AND datetime(o.created_at)<datetime(?)
          AND x.returned_received=1) AS returnedPieces,
      (SELECT COALESCE(SUM(COALESCE((SELECT SUM(c.quantity) FROM order_item_components c
          WHERE c.order_item_id=i.id),i.quantity)),0) FROM order_items i
        JOIN orders o ON o.id=i.order_id
        WHERE datetime(o.created_at)>=datetime(?) AND datetime(o.created_at)<datetime(?)
          AND o.fulfillment_status='delivered') AS keptPieces`,
      )
      .bind(start, end, start, end, start, end)
      .first<{ returnedPieces: number; keptPieces: number }>(),
    database
      .prepare(
        `SELECT created_at AS createdAt, total AS sales
        FROM orders WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)
          AND payment_status = 'paid' AND fulfillment_status NOT IN ('cancelled', 'returned')`,
      )
      .bind(start, end)
      .all<{ createdAt: string; sales: number }>(),
    database
      .prepare(
        `SELECT o.id, o.number, c.name AS customerName, o.total,
          o.payment_status AS paymentStatus, o.fulfillment_status AS fulfillmentStatus,
          o.created_at AS createdAt
        FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE datetime(o.created_at) >= datetime(?) AND datetime(o.created_at) < datetime(?)
        ORDER BY datetime(o.created_at) DESC, o.rowid DESC LIMIT 5`,
      )
      .bind(start, end)
      .all<DashboardRecentOrder>(),
    database
      .prepare(
        `SELECT oi.product_name AS productName, SUM(oi.quantity) AS quantity,
          SUM(oi.total) AS revenue
        FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE datetime(o.created_at) >= datetime(?) AND datetime(o.created_at) < datetime(?)
          AND o.payment_status = 'paid'
          AND o.fulfillment_status NOT IN ('cancelled', 'returned')
        GROUP BY oi.product_name ORDER BY quantity DESC, revenue DESC, productName LIMIT 5`,
      )
      .bind(start, end)
      .all<DashboardTopProduct>(),
    database
      .prepare(
        `SELECT source, COUNT(*) AS orders,
          COALESCE(SUM(CASE WHEN payment_status = 'paid' AND fulfillment_status NOT IN ('cancelled', 'returned') THEN total ELSE 0 END), 0) AS paidValue
        FROM orders WHERE datetime(created_at) >= datetime(?) AND datetime(created_at) < datetime(?)
        GROUP BY source ORDER BY orders DESC, source`,
      )
      .bind(start, end)
      .all<{ source: string; orders: number; paidValue: number }>(),
    database
      .prepare(
        `SELECT v.id, p.name_en AS productName, v.sku, v.size, v.color, v.stock
        FROM inventory_variants v JOIN products p ON p.id = v.product_id
        WHERE v.active = 1 AND p.active = 1 AND v.stock <= ?
        ORDER BY v.stock, p.name_en, v.size LIMIT 5`,
      )
      .bind(lowStockThreshold)
      .all<DashboardLowStockItem>(),
    database
      .prepare(
        `SELECT COUNT(*) AS value FROM inventory_variants v JOIN products p ON p.id = v.product_id
        WHERE v.active = 1 AND p.active = 1 AND v.stock <= ?`,
      )
      .bind(lowStockThreshold)
      .first<{ value: number }>(),
    getAbandonedCartMetrics(database, start, end),
    listAbandonedCarts(database, start, end),
  ])

  const commerceValues = {
    sales: Number(commerce?.sales || 0),
    placedValue: Number(commerce?.placedValue || 0),
    orders: Number(commerce?.orderCount || 0),
    paidOrders: Number(commerce?.paidOrders || 0),
    averageOrderValue: Math.round(Number(commerce?.averageOrderValue || 0)),
    itemsSold: Number(itemsSold?.value || 0),
    returnedPieces: Number(returnPieces?.returnedPieces || 0),
    keptPieces: Number(returnPieces?.keptPieces || 0),
    awaitingAction: Number(commerce?.awaitingAction || 0),
    onDelivery: Number(commerce?.onDelivery || 0),
    delivered: Number(commerce?.delivered || 0),
    cancelled: Number(commerce?.cancelled || 0),
    lowStock: Number(lowStockCount?.value || 0),
  }
  snapshot.metrics = snapshot.metrics.map((metric) => {
    if (metric.key in commerceValues) {
      return {
        ...metric,
        value: commerceValues[metric.key as keyof typeof commerceValues],
        availability: 'available' as const,
        note:
          (
            {
              sales: 'قيمة الطلبات المدفوعة حاليًا، شاملة الشحن وحسب تاريخ إنشاء الطلب.',
              placedValue: 'قيمة الطلبات غير الملغاة وغير المرتجعة، ولو لم تُدفع بعد.',
              orders: 'كل الطلبات المسجلة خلال الفترة، بما فيها الملغاة.',
              paidOrders: 'دُفعت ولم تُلغَ أو تُرجع.',
              averageOrderValue: 'المبالغ المحصّلة ÷ عدد الطلبات المدفوعة.',
              itemsSold: 'عدد القطع في الطلبات المدفوعة.',
              returnedPieces:
                'القطع في طلبات مرتجعة، والقطع المستلمة عند تبديل المقاس. الطقم يُحسب هودي وبنطلون.',
              keptPieces: 'القطع في الطلبات المسلّمة حاليًا، بعد تبديل المقاس. الطقم يُحسب قطعتين.',
              awaitingAction: 'طلبات حالتها في انتظار التأكيد.',
              onDelivery: 'تم شحنها أو خرجت للتوصيل.',
              delivered: 'طلبات حالتها تم التسليم.',
              cancelled: 'طلبات حالتها ملغاة.',
              lowStock: `مقاسات نشطة متبقي منها ${lowStockThreshold} قطع أو أقل؛ عدد كل المقاسات، لا أول خمسة فقط.`,
            } as Partial<Record<DashboardMetric['key'], string>>
          )[metric.key] || '',
      }
    }
    if (metric.key === 'abandonedCarts') {
      return {
        ...metric,
        value: recoveryMetrics.abandonedCount,
        availability: 'available' as const,
        note: 'سلات بلا نشاط لمدة ٥ دقائق على الأقل.',
      }
    }
    if (metric.key === 'recoveredCarts') {
      return {
        ...metric,
        value: recoveryMetrics.recoveredCount,
        availability: 'available' as const,
        note: 'سلات تحولت إلى طلبات.',
      }
    }
    if (metric.key === 'recoveredRevenue') {
      return {
        ...metric,
        value: recoveryMetrics.recoveredRevenue,
        availability: 'available' as const,
        note: 'قيمة الطلبات المنسوبة إلى سلات مستعادة.',
      }
    }
    return metric
  })

  const section = <T>(items: T[], populated: string, empty: string) => ({
    availability: items.length ? ('available' as const) : ('empty' as const),
    message: items.length ? populated : empty,
    items,
  })
  const salesByDay = new Map<string, number>()
  for (const item of salesTrend.results || []) {
    const timestamp = item.createdAt.replace(' ', 'T')
    const utc = Date.parse(/[zZ]|[+-]\d{2}:\d{2}$/.test(timestamp) ? timestamp : `${timestamp}Z`)
    if (Number.isNaN(utc)) continue
    const day = dateInCairo(utc)
    salesByDay.set(day, (salesByDay.get(day) || 0) + Number(item.sales))
  }
  const trend = [...salesByDay]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, sales]) => ({ date, sales }))
  snapshot.salesTrend = section(
    trend,
    'قيمة الطلبات المدفوعة حسب تاريخ إنشاء الطلب.',
    'لا توجد طلبات مدفوعة خلال الفترة.',
  )
  snapshot.recentOrders = section(
    recentOrders.results || [],
    'آخر الطلبات خلال الفترة.',
    'لا توجد طلبات خلال الفترة.',
  )
  snapshot.topProducts = section(
    (topProducts.results || []).map((item) => ({
      ...item,
      quantity: Number(item.quantity),
      revenue: Number(item.revenue),
    })),
    'المنتجات مرتبة حسب عدد القطع المدفوعة.',
    'لا توجد قطع في طلبات مدفوعة خلال الفترة.',
  )
  snapshot.sourcePerformance = section(
    (sourcePerformance.results || []).map((item) => ({
      source: item.source,
      orders: Number(item.orders),
      paidValue: Number(item.paidValue),
    })),
    'عدد الطلبات وقيمة المدفوع حسب المصدر المسجل.',
    'لا توجد طلبات خلال الفترة.',
  )
  snapshot.lowStock = section(
    lowStock.results || [],
    'مقاسات نشطة تحتاج متابعة.',
    'لا توجد مقاسات قليلة المخزون.',
  )
  snapshot.abandonedCarts = {
    availability: carts.length ? 'available' : 'empty',
    message: carts.length ? 'أحدث السلات المتروكة.' : 'لا توجد سلات متروكة في العرض الحالي.',
    items: carts.slice(0, 5),
  }
  const paidDays = trend.filter((day) => Number(day.sales) > 0).length
  const paidOrders = commerceValues.paidOrders
  const windowDays =
    Math.round(
      (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86400000,
    ) + 1
  const enoughForForecast = windowDays >= 3 && paidOrders >= 3 && paidDays >= 3
  snapshot.forecast = {
    value: enoughForForecast ? Math.round((commerceValues.sales / windowDays) * 7) : null,
    sampleOrders: paidOrders,
    method: enoughForForecast
      ? `تقدير ٧ أيام قادمة = قيمة الطلبات المدفوعة خلال الفترة المختارة ÷ ${windowDays} يوم × ٧. مبني على ${paidOrders} طلبات، وليس ضمانًا للمبيعات.`
      : 'يظهر التقدير إذا شملت الفترة ٣ أيام على الأقل وفيها ٣ طلبات مدفوعة على ٣ أيام مختلفة.',
  }
  const priorities: DashboardSnapshot['priorities'] = []
  if (commerceValues.awaitingAction > 0)
    priorities.push({
      key: 'pending',
      title: 'راجع الطلبات الجديدة',
      detail: 'طلبات ما زالت في انتظار التأكيد.',
      count: commerceValues.awaitingAction,
      to: '/admin/orders?status=pending',
    })
  if (commerceValues.onDelivery > 0)
    priorities.push({
      key: 'delivery',
      title: 'تابع الطلبات مع شركة الشحن',
      detail: 'طلبات تم شحنها أو خرجت للتوصيل خلال الفترة.',
      count: commerceValues.onDelivery,
      to: '/admin/orders',
    })
  if (commerceValues.lowStock > 0)
    priorities.push({
      key: 'stock',
      title: 'راجع المخزون',
      detail: `مقاسات وصل رصيدها إلى ${lowStockThreshold} قطع أو أقل.`,
      count: commerceValues.lowStock,
      to: '/admin/inventory',
    })
  if (recoveryMetrics.abandonedCount > 0)
    priorities.push({
      key: 'carts',
      title: 'تابع السلات المتروكة',
      detail: 'عملاء لم يكملوا الشراء بعد فترة عدم نشاط.',
      count: recoveryMetrics.abandonedCount,
      to: '/admin/abandoned-carts',
    })
  snapshot.priorities = priorities
  return snapshot
}
