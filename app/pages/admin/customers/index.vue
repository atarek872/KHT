<script setup lang="ts">
import type {
  AdminCustomerListResponse,
  CustomerPurchaseFilter,
  CustomerReturnFilter,
} from '../../../../shared/adminCustomer'

definePageMeta({ layout: 'admin' })
useSeoMeta({ title: 'Customers — KHT Admin', robots: 'noindex, nofollow' })
const searchDraft = ref('')
const query = ref('')
const purchase = ref<CustomerPurchaseFilter>('all')
const returns = ref<CustomerReturnFilter>('all')
const page = ref(1)
watch([query, purchase, returns], () => {
  page.value = 1
})
const { data, error, status, refresh } = await useFetch<AdminCustomerListResponse>(
  '/api/admin/customers',
  { query: { q: query, purchase, returns, page }, watch: [query, purchase, returns, page] },
)
const totalPages = computed(() =>
  Math.max(1, Math.ceil((data.value?.total || 0) / (data.value?.pageSize || 25))),
)
const money = (value: number) =>
  new Intl.NumberFormat('en-EG', {
    style: 'currency',
    currency: 'EGP',
    maximumFractionDigits: 0,
  }).format(value)
const date = (value?: string) =>
  value
    ? new Intl.DateTimeFormat('en-EG', { dateStyle: 'medium' }).format(new Date(value))
    : 'No orders'
function search() {
  query.value = searchDraft.value.trim().slice(0, 80)
}
</script>

<template>
  <div class="admin-shell__page admin-customers-page">
    <AdminPageHeader
      eyebrow="KHT / Operations"
      title="Customers"
      description="Buyers, returns and order history in one place."
    />
    <div v-if="data" class="admin-customer-overview" aria-label="Customer totals">
      <div>
        <span>All customers</span><strong>{{ data.summary.customers }}</strong>
      </div>
      <div>
        <span>Bought and kept</span><strong>{{ data.summary.buyers }}</strong>
      </div>
      <div>
        <span>Returned something</span><strong>{{ data.summary.returners }}</strong>
      </div>
      <div>
        <span>No completed purchase</span
        ><strong>{{ data.summary.customers - data.summary.buyers }}</strong>
      </div>
    </div>
    <form class="admin-customer-search" role="search" @submit.prevent="search">
      <AdminInput
        v-model="searchDraft"
        label="Search customers"
        placeholder="Phone, name, or email"
      />
      <AdminButton type="submit" variant="secondary">Search</AdminButton>
    </form>
    <p class="admin-customer-search__priority">Search priority: phone, name, then email.</p>
    <div class="admin-customer-filters">
      <label
        >Purchase history
        <select v-model="purchase">
          <option value="all">All customers</option>
          <option value="purchased">Purchased</option>
          <option value="not-purchased">No completed purchase</option>
        </select>
      </label>
      <label
        >Return history
        <select v-model="returns">
          <option value="all">All</option>
          <option value="returned">Returned item or order</option>
          <option value="not-returned">No return recorded</option>
        </select>
      </label>
      <span v-if="data" class="admin-customer-result-count" role="status"
        >{{ data.total }} matching customers</span
      >
    </div>

    <div v-if="status === 'pending' && !data" class="admin-orders-loading" role="status">
      <AdminLoader label="Loading customers" /><span />
    </div>
    <AdminEmptyState
      v-else-if="error"
      title="Customers unavailable"
      description="Customer records could not be loaded."
      ><template #actions
        ><AdminButton @click="refresh()">Retry</AdminButton></template
      ></AdminEmptyState
    >
    <AdminEmptyState
      v-else-if="!data?.items.length"
      title="No customers found"
      description="Try changing the search or filters."
    />
    <template v-else-if="data">
      <div class="admin-customers-desktop">
        <AdminTable label="Customers"
          ><thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Phone</th>
              <th scope="col">Email</th>
              <th scope="col">Orders</th>
              <th scope="col">Purchase</th>
              <th scope="col">Returns</th>
              <th scope="col">Total spent</th>
              <th scope="col">Last order</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="customer in data.items" :key="customer.id">
              <td>
                <NuxtLink :to="`/admin/customers/${customer.id}`">{{ customer.name }}</NuxtLink>
              </td>
              <td dir="ltr">{{ customer.phone }}</td>
              <td>{{ customer.email || '—' }}</td>
              <td>{{ customer.ordersCount }}</td>
              <td>
                {{
                  customer.purchasedOrders
                    ? `${customer.purchasedOrders} completed`
                    : 'No completed purchase'
                }}
              </td>
              <td>
                {{
                  customer.returnedOrders + customer.returnedExchanges
                    ? `${customer.returnedOrders} orders · ${customer.returnedExchanges} exchanges`
                    : 'No returns'
                }}
              </td>
              <td>{{ money(customer.totalSpent) }}</td>
              <td>{{ date(customer.lastOrderAt) }}</td>
            </tr>
          </tbody></AdminTable
        >
      </div>
      <div class="admin-customers-mobile" aria-label="Customers">
        <NuxtLink
          v-for="customer in data.items"
          :key="customer.id"
          :to="`/admin/customers/${customer.id}`"
          class="admin-customer-card"
        >
          <header>
            <strong>{{ customer.name }}</strong
            ><span>{{ customer.phone }}</span>
          </header>
          <p>{{ customer.email || 'No email' }}</p>
          <div class="admin-customer-card__states">
            <span>{{
              customer.purchasedOrders
                ? `${customer.purchasedOrders} completed purchases`
                : 'No completed purchase'
            }}</span
            ><span>{{
              customer.returnedOrders + customer.returnedExchanges
                ? 'Return recorded'
                : 'No returns'
            }}</span>
          </div>
          <dl>
            <div>
              <dt>Orders</dt>
              <dd>{{ customer.ordersCount }}</dd>
            </div>
            <div>
              <dt>Total spent</dt>
              <dd>{{ money(customer.totalSpent) }}</dd>
            </div>
            <div>
              <dt>Last order</dt>
              <dd>{{ date(customer.lastOrderAt) }}</dd>
            </div>
          </dl>
        </NuxtLink>
      </div>
      <nav v-if="totalPages > 1" class="admin-customer-pagination" aria-label="Customer pages">
        <button type="button" :disabled="page <= 1 || status === 'pending'" @click="page--">
          Previous
        </button>
        <span>Page {{ page }} of {{ totalPages }}</span>
        <button
          type="button"
          :disabled="page >= totalPages || status === 'pending'"
          @click="page++"
        >
          Next
        </button>
      </nav>
    </template>
  </div>
</template>
