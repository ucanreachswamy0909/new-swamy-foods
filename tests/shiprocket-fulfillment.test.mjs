import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, nextResolve) {
      try {
        return await nextResolve(specifier, context);
      } catch (err) {
        if (
          err &&
          err.code === "ERR_MODULE_NOT_FOUND" &&
          (specifier.startsWith("./") || specifier.startsWith("../")) &&
          !/\\.(mjs|cjs|js|ts|tsx|json)$/.test(specifier)
        ) {
          return nextResolve(specifier + ".ts", context);
        }
        throw err;
      }
    }
  `)}`
);

const {
  assignShiprocketAwb,
  createShiprocketOrder,
  mapShiprocketTrackingStatusToOrderStatus,
  scheduleShiprocketPickup,
  trackShiprocketAwb,
} = await import("../lib/shiprocket.ts");

test("Shiprocket live fulfillment creates adhoc order, assigns AWB, schedules pickup, and tracks live AWB scans", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method });

    if (String(url).includes("/orders/create/adhoc")) {
      return new Response(
        JSON.stringify({
          order_id: 9876543,
          shipment_id: 5544332,
          status: "NEW",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (String(url).includes("/courier/assign/awb")) {
      return new Response(
        JSON.stringify({
          awb_assign_status: 1,
          response: {
            data: {
              awb_code: "SR123456789IN",
              courier_name: "BlueDart Surface",
              courier_company_id: 43,
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (String(url).includes("/courier/generate/pickup")) {
      return new Response(
        JSON.stringify({
          pickup_status: 1,
          response: {
            data: "Pickup scheduled",
            pickup_scheduled_date: "2026-11-22 10:00:00",
            pickup_token_number: "PKP-2026-991",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (String(url).includes("/courier/track/awb/SR123456789IN")) {
      return new Response(
        JSON.stringify({
          tracking_data: {
            track_url: "https://shiprocket.co/tracking/SR123456789IN",
            shipment_track: [
              {
                courier_name: "BlueDart Surface",
                current_status: "Out For Delivery",
                edd: "2026-11-24",
              },
            ],
            shipment_track_activities: [
              {
                date: "2026-11-24 08:30:00",
                status: "OFD",
                activity: "Out for delivery",
                location: "Visakhapatnam Hub",
              },
              {
                date: "2026-11-22 14:00:00",
                status: "PKP",
                activity: "Picked up from Madugula",
                location: "Anakapalli",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ message: "Unexpected URL" }), { status: 404 });
  };

  const created = await createShiprocketOrder(
    {
      orderId: "SF-ORD-1001",
      orderDateIso: "2026-11-21T10:00:00.000Z",
      billingCustomerName: "Ramesh Kumar",
      billingAddress: "Main Road, Madugula",
      billingCity: "Visakhapatnam",
      billingPincode: "530001",
      billingState: "Andhra Pradesh",
      billingPhone: "9876543210",
      items: [
        { name: "Dry Fruit Madugula Halwa 1kg", sku: "MH-1KG", units: 2, selling_price: 650 },
      ],
      subtotal: 1300,
      weightKg: 2.2,
      lengthCm: 24,
      breadthCm: 18,
      heightCm: 12,
    },
    { fetchImpl: fakeFetch, tokenOverride: "sr_live_test_token" }
  );

  assert.equal(created.ok, true);
  if (created.ok) {
    assert.equal(created.data.shiprocketOrderId, "9876543");
    assert.equal(created.data.shipmentId, "5544332");
  }

  const awb = await assignShiprocketAwb(
    { shipmentId: "5544332" },
    { fetchImpl: fakeFetch, tokenOverride: "sr_live_test_token" }
  );
  assert.equal(awb.ok, true);
  if (awb.ok) {
    assert.equal(awb.data.awbCode, "SR123456789IN");
    assert.equal(awb.data.courierName, "BlueDart Surface");
    assert.equal(awb.data.courierCompanyId, 43);
  }

  const pickup = await scheduleShiprocketPickup(
    { shipmentId: "5544332" },
    { fetchImpl: fakeFetch, tokenOverride: "sr_live_test_token" }
  );
  assert.equal(pickup.ok, true);
  if (pickup.ok) {
    assert.equal(pickup.data.pickupTokenNumber, "PKP-2026-991");
  }

  const tracking = await trackShiprocketAwb("SR123456789IN", {
    fetchImpl: fakeFetch,
    tokenOverride: "sr_live_test_token",
  });
  assert.equal(tracking.ok, true);
  if (tracking.ok) {
    assert.equal(tracking.data.currentStatus, "Out For Delivery");
    assert.equal(tracking.data.mappedOrderStatus, "out_for_delivery");
    assert.equal(tracking.data.scans.length, 2);
    assert.equal(tracking.data.trackUrl, "https://shiprocket.co/tracking/SR123456789IN");
  }

  assert.equal(calls.length, 4);
});

test("Shiprocket tracking status mapper handles transit, OFD, delivered, and RTO honestly", () => {
  assert.equal(mapShiprocketTrackingStatusToOrderStatus("Picked Up"), "shipped");
  assert.equal(mapShiprocketTrackingStatusToOrderStatus("In Transit"), "shipped");
  assert.equal(mapShiprocketTrackingStatusToOrderStatus("Out For Delivery"), "out_for_delivery");
  assert.equal(mapShiprocketTrackingStatusToOrderStatus("Delivered"), "delivered");
  assert.equal(mapShiprocketTrackingStatusToOrderStatus("Undelivered"), null);
  assert.equal(mapShiprocketTrackingStatusToOrderStatus("RTO Delivered"), "returned");
});

test("Shiprocket fulfillment APIs fail loudly on missing credentials, API errors, or timeouts (never fake AWB)", async () => {
  const unconfigured = await createShiprocketOrder(
    {
      orderId: "SF-ORD-1002",
      orderDateIso: "2026-11-21T10:00:00.000Z",
      billingCustomerName: "Test User",
      billingAddress: "Street 1",
      billingCity: "Hyderabad",
      billingPincode: "500001",
      billingState: "Telangana",
      billingPhone: "9876543210",
      items: [{ name: "Halwa", sku: "H1", units: 1, selling_price: 500 }],
      subtotal: 500,
      weightKg: 0.6,
      lengthCm: 20,
      breadthCm: 15,
      heightCm: 10,
    },
    { env: {} }
  );
  assert.equal(unconfigured.ok, false);
  if (!unconfigured.ok) {
    assert.equal(unconfigured.status, "unconfigured");
  }

  const timeoutFetch = async () => {
    const err = new Error("Aborted");
    err.name = "TimeoutError";
    throw err;
  };
  const timedOut = await trackShiprocketAwb("SR999", {
    fetchImpl: timeoutFetch,
    tokenOverride: "sr_live_test_token",
  });
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) {
    assert.equal(timedOut.status, "timeout");
  }
});
