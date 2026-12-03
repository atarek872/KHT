<script setup lang="ts">
import type { AdminCustomerDetail } from '../../../../shared/adminCustomer'
import DashboardSectionState from '../../../components/admin/dashboard/DashboardSectionState.vue'
import OrderStatus from '../../../components/admin/orders/OrderStatus.vue'
import type { ShippingZone } from '../../../../shared/shipping'

definePageMeta({ layout: 'admin' })
const route = useRoute()
const id = computed(() => String(route.params.id || ''))
const {
  data: customer,
  error,
  status,
  refresh,
} = await useFetch<AdminCustomerDetail>(
  () => `/api/admin/customers/${encodeURIComponent(id.value)}`,
)
const { data: shippingData } = await useFetch<{ items: ShippingZone[] }>('/api/admin/shipping')
const editingAddress = ref(false)
const addressBusy = ref(false)
const addressError = ref('')
const addressSuccess = ref('')
const addressDraft = reactive({ address: '', city: '', governorate: '' })
watch(
  customer,
  (value) => {
    if (value)
      Object.assign(addressDraft, {
        address: value.address,
        city: value.city,
        governorate: value.governorate,
      })
  },
  { immediate: true },
)
function cancelAddress() {
  editingAddress.value = false
  addressError.value = ''
  if (customer.value)
    Object.assign(addressDraft, {
      address: customer.value.address,
      city: customer.value.city,
      governorate: customer.value.governorate,
    })
}
async function saveAddress() {
  if (!customer.value || addressBusy.value) return
  addressBusy.value = true
  addressError.value = ''
  addressSuccess.value = ''
  try {
    await $fetch(`/api/admin/customers/${encodeURIComponent(id.value)}/address`, {
      method: 'PATCH',
      body: addressDraft,
    })
    customer.value = await $fetch<AdminCustomerDetail>(
      `/api/admin/customers/${encodeURIComponent(id.value)}`,
    )
    editingAddress.value = false
    addressSuccess.value =
      'Customer address saved. Existing order labels keep their own delivery address.'
  } catch (cause: unknown) {
    const failure = cause as { data?: { statusMessage?: string } }
    addressError.value = failure.data?.statusMessage || 'Address could not be saved. Try again.'
  } finally {
    addressBusy.value = false
  }
}
const money = (value: number) =>
  new Intl.NumberFormat('en-EG', {
    style: 'currency',
    currency: 'EGP',
    maximumFractionDigits: 0,
  }).format(value)
const date = (value: string) =>
  new Intl.DateTimeFormat('en-EG', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
useSeoMeta({
  title: () => (customer.value ? `${customer.value.name} — KHT Admin` : 'Customer — KHT Admin'),
  robots: 'noindex, nofollow',
})
</script>

<template>
  <div class="admin-shell__page admin-customer-detail-page">
    <NuxtLink to="/admin/customers" class="admin-order-back"
      ><KhtIcon name="arrow" />Back to customers</NuxtLink
    >
    <div v-if="status === 'pending' && !customer" class="admin-orders-loading" role="status">
      <AdminLoader label="Loading customer" /><span />
    </div>
    <AdminEmptyState
      v-else-if="error"
      title="Customer unavailable"
      description="The customer could not be loaded."
      ><template #actions
        ><AdminButton @click="refresh()">Retry</AdminButton></template
      ></AdminEmptyState
    >
    <template v-else-if="customer">
      <AdminPageHeader
        eyebrow="Customer"
        :title="customer.name"
        :description="`Customer since ${date(customer.createdAt)}`"
      />
      <div class="admin-customer-metrics">
        <div>
          <span>Orders</span><strong>{{ customer.ordersCount }}</strong>
        </div>
        <div>
          <span>Total spent</span><strong>{{ money(customer.totalSpent) }}</strong>
        </div>
        <div>
          <span>Last order</span
          ><strong>{{ customer.lastOrderAt ? date(customer.lastOrderAt) : 'No orders' }}</strong>
        </div>
      </div>
      <div class="admin-customer-activity">
        <span>{{ customer.purchasedOrders }} completed purchases</span
        ><span>{{ customer.returnedOrders }} returned orders</span
        ><span>{{ customer.returnedExchanges }} returned exchanges</span>
      </div>
      <div class="admin-customer-detail__grid">
        <div class="admin-customer-detail__main">
          <AdminSection title="Order history" description="Most recent orders first.">
            <div v-if="customer.orders.length" class="admin-customer-orders">
              <NuxtLink
                v-for="order in customer.orders"
                :key="order.id"
                :to="`/admin/orders/${order.id}`"
              >
                <div>
                  <strong>{{ order.number }}</strong
                  ><span>{{ date(order.createdAt) }}</span>
                </div>
                <span>{{ money(order.total) }}</span>
                <OrderStatus :value="order.paymentStatus" label="Payment status" /><OrderStatus
                  :value="order.fulfillmentStatus"
                  label="Fulfillment status"
                />
              </NuxtLink>
            </div>
            <DashboardSectionState
              v-else
              availability="empty"
              message="This customer has no orders yet."
            />
          </AdminSection>
        </div>
        <aside>
          <AdminSection title="Contact information"
            ><dl class="admin-order-facts">
              <div>
                <dt>Name</dt>
                <dd>{{ customer.name }}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd dir="ltr">{{ customer.phone }}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{{ customer.email || 'Not provided' }}</dd>
              </div>
            </dl></AdminSection
          >
          <AdminSection title="Address">
            <address v-if="!editingAddress" class="admin-customer-address">
              {{ customer.address }}<br />{{ customer.city }}<br />{{ customer.governorate }}
            </address>
            <button
              v-if="!editingAddress"
              type="button"
              class="admin-button admin-button--secondary"
              @click="editingAddress = true"
            >
              Edit customer address
            </button>
            <form v-else class="admin-customer-address-form" @submit.prevent="saveAddress">
              <AdminInput
                v-model="addressDraft.address"
                label="Street address"
                required
                maxlength="500"
              />
              <AdminInput
                v-model="addressDraft.city"
                label="City or area"
                required
                maxlength="100"
              />
              <label for="customer-governorate">Governorate</label>
              <select id="customer-governorate" v-model="addressDraft.governorate" required>
                <option
                  v-for="zone in shippingData?.items.filter((item) => item.enabled) || []"
                  :key="zone.governorate"
                  :value="zone.governorate"
                >
                  {{ zone.governorate }}
                </option>
              </select>
              <p v-if="addressError" role="alert" class="admin-create-order__error">
                {{ addressError }}
              </p>
              <div>
                <AdminButton type="submit" :loading="addressBusy" :disabled="addressBusy"
                  >Save address</AdminButton
                ><button
                  type="button"
                  class="admin-button admin-button--quiet"
                  :disabled="addressBusy"
                  @click="cancelAddress"
                >
                  Cancel
                </button>
              </div>
            </form>
            <p v-if="addressSuccess" role="status" class="admin-order-action__success">
              {{ addressSuccess }}
            </p>
            <p class="admin-customer-address-note">
              This customer record is used for future orders. Edit an open order's delivery address
              on that order.
            </p>
          </AdminSection>
        </aside>
      </div>
    </template>
  </div>
</template>
