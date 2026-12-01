import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'

// Credentials must be present before the service (and env) are loaded.
process.env.SHIPROCKET_EMAIL = 'api-user@example.com'
process.env.SHIPROCKET_PASSWORD = 'secret'
process.env.SHIPROCKET_PICKUP_LOCATION = 'work'

const shiprocket = await import('../../src/services/shiprocket.service.js')

type Call = { method: string; path: string; body: any; auth: string | null }

const realFetch = globalThis.fetch
let calls: Call[] = []

/** Route table for the fake Shiprocket API: "METHOD /path" → list of responses, used in order. */
function mockApi(routes: Record<string, Array<{ status?: number; body: unknown }>>) {
  const queues = new Map(Object.entries(routes).map(([key, value]) => [key, [...value]]))

  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(input))
    const path = url.pathname.replace(/^\/v1\/external/, '')
    const method = String(init.method || 'GET')
    const headers = (init.headers || {}) as Record<string, string>
    calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null, auth: headers.Authorization || null })

    const queue = queues.get(`${method} ${path}`)
    if (!queue || queue.length === 0) throw new Error(`Unexpected Shiprocket call: ${method} ${path}`)
    const next = queue.length > 1 ? queue.shift()! : queue[0]
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 })
  }) as typeof fetch
}

const login = { body: { token: 'tok-1' } }

describe('Shiprocket service', () => {
  beforeEach(() => {
    calls = []
    shiprocket.clearToken()
  })

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('logs in once and reuses the token', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /courier/generate/label': [{ body: { label_created: 1, label_url: 'https://labels.example/1.pdf' } }],
    })

    assert.equal(await shiprocket.generateLabel(11), 'https://labels.example/1.pdf')
    assert.equal(await shiprocket.generateLabel(11), 'https://labels.example/1.pdf')

    assert.equal(calls.filter(c => c.path === '/auth/login').length, 1)
    assert.equal(calls[1].auth, 'Bearer tok-1')
    assert.deepEqual(calls[1].body, { shipment_id: [11] })
  })

  it('logs in again when Shiprocket rejects a stale token', async () => {
    mockApi({
      'POST /auth/login': [login, { body: { token: 'tok-2' } }],
      'POST /courier/generate/label': [
        { status: 401, body: { message: 'Token has expired' } },
        { body: { label_created: 1, label_url: 'https://labels.example/2.pdf' } },
      ],
    })

    assert.equal(await shiprocket.generateLabel(12), 'https://labels.example/2.pdf')
    assert.equal(calls.filter(c => c.path === '/auth/login').length, 2)
    assert.equal(calls.at(-1)!.auth, 'Bearer tok-2')
  })

  it('reports a failed login clearly', async () => {
    mockApi({ 'POST /auth/login': [{ status: 403, body: { message: 'Invalid email and password combination' } }] })

    await assert.rejects(shiprocket.generateLabel(1), (err: any) => {
      assert.ok(err instanceof shiprocket.ShiprocketError)
      assert.match(err.message, /Shiprocket login failed: Invalid email and password combination/)
      return true
    })
  })

  it('lists couriers cheapest first and flags the recommended one', async () => {
    mockApi({
      'POST /auth/login': [login],
      'GET /courier/serviceability/': [{
        body: {
          data: {
            shiprocket_recommended_courier_id: 10,
            available_courier_companies: [
              { courier_company_id: 10, courier_name: 'Delhivery Surface', rate: 82.5, freight_charge: 82.5, cod_charges: 0, etd: 'Nov 30, 2026', estimated_delivery_days: '4', rating: 4.3, is_surface: true },
              { courier_company_id: 33, courier_name: 'Xpressbees Air', rate: 61, freight_charge: 61, cod_charges: 0, etd: 'Nov 28, 2026', estimated_delivery_days: '2', rating: 3.9, is_surface: false },
            ],
          },
        },
      }],
    })

    const couriers = await shiprocket.checkServiceability({ pickupPincode: '600001', deliveryPincode: '560001', weightKg: 0.5 })

    assert.deepEqual(couriers.map(c => c.name), ['Xpressbees Air', 'Delhivery Surface'])
    assert.equal(couriers[1].recommended, true)
    assert.equal(couriers[0].recommended, false)
    assert.equal(couriers[0].courierId, 33)
  })

  it('treats an unserviceable pincode as no couriers, not an error', async () => {
    mockApi({
      'POST /auth/login': [login],
      'GET /courier/serviceability/': [{ status: 404, body: { message: 'Delivery postcode not serviceable' } }],
    })

    assert.deepEqual(
      await shiprocket.checkServiceability({ pickupPincode: '600001', deliveryPincode: '999999', weightKg: 0.5 }),
      [],
    )
  })

  const shipmentInput = {
    reference: 'A1-1001',
    orderDate: new Date('2026-11-25T10:00:00Z'),
    customerName: 'Priya Devi Raman',
    email: 'priya@example.com',
    phone: '9876543210',
    address: '12 Temple Street',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560001',
    items: [{ name: 'Silk saree', sku: '', quantity: 2, price: 1500 }],
    cod: false,
    orderTotal: 3060,
    weightKg: 1,
    lengthCm: 30,
    breadthCm: 25,
    heightCm: 10,
  }

  it('sends the order in the shape Shiprocket expects', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /orders/create/adhoc': [{ body: { order_id: 5001, shipment_id: 7001, status: 'NEW' } }],
    })

    const created = await shiprocket.createShipment(shipmentInput)
    assert.deepEqual(created, { shiprocketOrderId: 5001, shipmentId: 7001, status: 'NEW' })

    const sent = calls.at(-1)!.body
    assert.equal(sent.order_id, 'A1-1001')
    assert.equal(sent.order_date, '2026-11-25 15:30') // 10:00 UTC in Indian time
    assert.equal(sent.pickup_location, 'work')
    assert.equal(sent.billing_customer_name, 'Priya')
    assert.equal(sent.billing_last_name, 'Devi Raman')
    assert.equal(sent.payment_method, 'Prepaid')
    assert.equal(sent.sub_total, 3060)
    assert.equal(sent.weight, 1)
    assert.deepEqual(sent.order_items, [{ name: 'Silk saree', sku: 'ITEM-1', units: 2, selling_price: 1500 }])
  })

  it('fails when Shiprocket answers 200 without a shipment (e.g. wrong pickup location)', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /orders/create/adhoc': [{ body: { message: 'Wrong Pickup location entered. Please choose one location from data' } }],
    })

    await assert.rejects(shiprocket.createShipment(shipmentInput), /Wrong Pickup location entered/)
  })

  it('surfaces field-level validation errors', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /orders/create/adhoc': [{
        status: 422,
        body: { message: 'Oops! Invalid Data.', errors: { billing_phone: ['The billing phone must be 10 digits.'] } },
      }],
    })

    await assert.rejects(shiprocket.createShipment(shipmentInput), /Oops! Invalid Data\. The billing phone must be 10 digits\./)
  })

  it('reads the AWB from the nested assign response', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /courier/assign/awb': [{
        body: { awb_assign_status: 1, response: { data: { awb_code: '1234567890', courier_company_id: 10, courier_name: 'Delhivery Surface' } } },
      }],
    })

    assert.deepEqual(await shiprocket.assignAwb(7001, 10), { awbCode: '1234567890', courierId: 10, courierName: 'Delhivery Surface' })
    assert.deepEqual(calls.at(-1)!.body, { shipment_id: 7001, courier_id: 10 })
  })

  it('fails when the courier refuses to issue an AWB', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /courier/assign/awb': [{
        body: { awb_assign_status: 0, response: { data: { awb_assign_error: 'Insufficient wallet balance' } } },
      }],
    })

    await assert.rejects(shiprocket.assignAwb(7001, 10), /Insufficient wallet balance/)
  })

  it('cancels by Shiprocket order id', async () => {
    mockApi({
      'POST /auth/login': [login],
      'POST /orders/cancel': [{ body: { status_code: 200, message: 'Order cancelled successfully.' } }],
    })

    await shiprocket.cancelShiprocketOrder('5001')
    assert.deepEqual(calls.at(-1)!.body, { ids: [5001] })
  })

  it('maps courier statuses onto the order pipeline', () => {
    assert.equal(shiprocket.mapShiprocketStatus('PICKED UP'), 'dispatched')
    assert.equal(shiprocket.mapShiprocketStatus('In Transit'), 'dispatched')
    assert.equal(shiprocket.mapShiprocketStatus('OUT_FOR_DELIVERY'), 'out_for_delivery')
    assert.equal(shiprocket.mapShiprocketStatus('Delivered'), 'delivered')
    assert.equal(shiprocket.mapShiprocketStatus('RTO INITIATED'), 'rto')
    assert.equal(shiprocket.mapShiprocketStatus('RTO DELIVERED'), 'returned')
  })

  it('never lets a cancelled shipment or an unknown status move the order', () => {
    assert.equal(shiprocket.mapShiprocketStatus('CANCELED'), null)
    assert.equal(shiprocket.mapShiprocketStatus('CANCELLED'), null)
    assert.equal(shiprocket.mapShiprocketStatus('PICKUP SCHEDULED'), null)
    assert.equal(shiprocket.mapShiprocketStatus(''), null)
  })
})
