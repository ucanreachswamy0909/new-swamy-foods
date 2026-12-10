import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootUrl = pathToFileURL(root).href;

register(
  `data:text/javascript,${encodeURIComponent(`
    const ROOT_URL = ${JSON.stringify(rootUrl)};
    export async function resolve(specifier, context, nextResolve) {
      let target = specifier;
      if (target.startsWith("@/")) {
        target = ROOT_URL + "/" + target.slice(2);
      }
      try {
        return await nextResolve(target, context);
      } catch (err) {
        if (
          err &&
          err.code === "ERR_MODULE_NOT_FOUND" &&
          (target.startsWith("./") || target.startsWith("../") || target.startsWith("file://")) &&
          !/\\.(mjs|cjs|js|ts|tsx|json)$/.test(target)
        ) {
          return nextResolve(target + ".ts", context);
        }
        throw err;
      }
    }
  `)}`
);

const referrals = await import("../lib/referrals.ts");
const store = await import("../lib/referrals-store.ts");
const multiSeller = await import("../lib/multi-seller-orders.ts");

const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

const DAY_MS = 86_400_000;
const BASE_TIME = Date.now();

const UID_CUSTOMER_A = "11111111-1111-4111-8111-111111111111";
const UID_CUSTOMER_B = "22222222-2222-4222-8222-222222222222";
const UID_CUSTOMER_C = "33333333-3333-4333-8333-333333333333";
const UID_PARTNER_A = "44444444-4444-4444-8444-444444444444";
const UID_PARTNER_B = "55555555-5555-4555-8555-555555555555";
const UID_RETAILER_A = "66666666-6666-4666-8666-666666666666";
const UID_ADMIN = "99999999-9999-4999-8999-999999999999";

function createTestEnv(overrides = {}) {
  const env = store.createInMemoryReferralStoreAdapter({
    masterSwitchEnabled: overrides.masterSwitchEnabled ?? true,
    settings: overrides.settings,
  });

  const defaultProfiles = [
    { id: UID_CUSTOMER_A, full_name: "Aarav Sharma", role: "customer", business_name: null },
    { id: UID_CUSTOMER_B, full_name: "Bhavya Reddy", role: "customer", business_name: null },
    { id: UID_CUSTOMER_C, full_name: "Charan Rao", role: "customer", business_name: null },
    {
      id: UID_PARTNER_A,
      full_name: "Madugula Sweets Owner",
      role: "business_partner",
      business_name: "Sri Venkata Halwa House",
    },
    {
      id: UID_PARTNER_B,
      full_name: "Godavari Pickles Owner",
      role: "business_partner",
      business_name: "Godavari Heritage Foods",
    },
    {
      id: UID_RETAILER_A,
      full_name: "Vizag Gourmet Mart",
      role: "retailer",
      business_name: "Vizag Gourmet Mart",
    },
    { id: UID_ADMIN, full_name: "Swamy Admin", role: "admin", business_name: null },
    ...(overrides.profiles || []),
  ];

  for (const p of defaultProfiles) {
    env.state.profiles.set(p.id, p);
  }
  for (const ord of overrides.orders || []) {
    env.state.orders.set(ord.id, ord);
  }

  return env;
}

// ---------------------------------------------------------------------------
// SCENARIOS 1–3: 3 REFERRAL CATEGORIES & UNIQUE CODE GENERATION
// ---------------------------------------------------------------------------

test("1. Customer referral code generation & uniqueness", async () => {
  const { adapter } = createTestEnv();
  const a1 = await store.getOrCreateReferralAccount({ userId: UID_CUSTOMER_A }, adapter);
  const a2 = await store.getOrCreateReferralAccount({ userId: UID_CUSTOMER_A }, adapter);
  const b1 = await store.getOrCreateReferralAccount({ userId: UID_CUSTOMER_B }, adapter);

  assert.equal(a1.migrationPending, false);
  assert.ok(a1.account);
  assert.equal(a1.account.referrer_type, "customer");
  assert.ok(a1.account.referral_code.startsWith("SWAMY"));
  assert.equal(a1.account.referral_code, a2.account.referral_code);
  assert.notEqual(a1.account.referral_code, b1.account.referral_code);
});

test("2. Business Partner referral code generation & category isolation", async () => {
  const { adapter } = createTestEnv();
  const p = await store.getOrCreateReferralAccount(
    { userId: UID_PARTNER_A, requestedMode: "business_partner" },
    adapter
  );
  assert.ok(p.account);
  assert.equal(p.account.referrer_type, "business_partner");
  assert.ok(p.account.referral_code.startsWith("SWAMYP"));

  const pub = await store.lookupPublicReferralCode(p.account.referral_code, adapter);
  assert.equal(pub.valid, true);
  assert.equal(pub.referrerType, "business_partner");
  assert.ok(pub.referrerDisplayName);
});

test("3. Retailer referral code generation & category isolation", async () => {
  const { adapter } = createTestEnv();
  const r = await store.getOrCreateReferralAccount(
    { userId: UID_RETAILER_A, requestedMode: "retailer" },
    adapter
  );
  assert.ok(r.account);
  assert.equal(r.account.referrer_type, "retailer");
  assert.ok(r.account.referral_code.startsWith("SWAMYR"));
});

// ---------------------------------------------------------------------------
// SCENARIOS 4–8: ATTRIBUTION & ANTI-ABUSE RULES
// ---------------------------------------------------------------------------

test("4. New customer registration via referral link creates immutable attribution", async () => {
  const { adapter } = createTestEnv();
  const { account: refAcc } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  const res = await store.captureReferralAttribution(
    {
      referredUserId: UID_CUSTOMER_B,
      referralCode: refAcc.referral_code,
      attributionSource: "register_link",
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(res.success, true);
  assert.equal(res.referral.referrer_user_id, UID_CUSTOMER_A);
  assert.equal(res.referral.referred_user_id, UID_CUSTOMER_B);
  assert.equal(res.referral.status, "REGISTERED");

  // Re-submitting the exact same code (e.g. OAuth callback retry) is safely idempotent
  const retry = await store.captureReferralAttribution(
    {
      referredUserId: UID_CUSTOMER_B,
      referralCode: refAcc.referral_code,
      nowMs: BASE_TIME + 5000,
    },
    adapter
  );
  assert.equal(retry.success, true);
  assert.equal(retry.alreadyAttributed, true);
});

test("5. Prevention of self-referral", async () => {
  const { adapter } = createTestEnv();
  const { account } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  const res = await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_A, referralCode: account.referral_code },
    adapter
  );
  assert.equal(res.success, false);
  assert.equal(res.code, "SELF_REFERRAL");
});

test("6. Prevention of duplicate referral / changing referrer once attributed", async () => {
  const { adapter } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  const { account: accP } = await store.getOrCreateReferralAccount(
    { userId: UID_PARTNER_A },
    adapter
  );

  const first = await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code },
    adapter
  );
  assert.equal(first.success, true);

  const second = await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accP.referral_code },
    adapter
  );
  assert.equal(second.success, false);
  assert.equal(second.code, "DUPLICATE_REFERRAL");
});

test("7. Prevention of referral attribution for existing customer with prior paid orders", async () => {
  const { adapter } = createTestEnv({
    orders: [
      {
        id: "ord_prior_001",
        user_id: UID_CUSTOMER_B,
        payment_status: "paid",
        order_status: "delivered",
        total_amount: 800,
        delivered_at: new Date(BASE_TIME - 10 * DAY_MS).toISOString(),
        razorpay_order_id: "order_prior_001",
      },
    ],
  });
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );

  const res = await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code },
    adapter
  );
  assert.equal(res.success, false);
  assert.equal(res.code, "EXISTING_CUSTOMER");
});

test("8. Referral attribution blocked when Admin disables master or category switch", async () => {
  const { adapter, state } = createTestEnv({ masterSwitchEnabled: false });
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );

  const blockedMaster = await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code },
    adapter
  );
  assert.equal(blockedMaster.success, false);
  assert.equal(blockedMaster.code, "PROGRAM_INACTIVE");

  // Re-enable master, disable only partner referrals
  state.masterSwitchEnabled = true;
  state.settings.partner_referral_enabled = false;
  const { account: accP } = await store.getOrCreateReferralAccount(
    { userId: UID_PARTNER_A },
    adapter
  );
  const blockedPartner = await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accP.referral_code },
    adapter
  );
  assert.equal(blockedPartner.success, false);
  assert.equal(blockedPartner.code, "PROGRAM_INACTIVE");
});

// ---------------------------------------------------------------------------
// SCENARIOS 9–14: FIRST QUALIFYING PAID ORDER, CAPS, DELIVERY & RELEASE
// ---------------------------------------------------------------------------

test("9. First qualifying paid order creates PENDING reward (NOT spendable yet)", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );

  state.orders.set("ord_001", {
    id: "ord_001",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "confirmed",
    total_amount: 850,
    delivered_at: null,
    razorpay_order_id: "order_rzp_001",
  });

  const bonus = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_001",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 850, quantity: 1, category: "Halwa" }],
      orderSubtotalRupees: 850,
      paymentStatus: "paid",
      nowMs: BASE_TIME + 1000,
    },
    adapter
  );

  assert.equal(bonus.created, true);
  assert.equal(bonus.referrerBonusPaise, 10000); // ₹100
  assert.equal(bonus.welcomeRewardPaise, 5000); // ₹50

  // Referrer wallet must show ₹100 PENDING and ₹0 AVAILABLE/SPENDABLE!
  const dash = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 2000 },
    adapter
  );
  assert.equal(dash.wallet.pendingRupees, 100);
  assert.equal(dash.wallet.availableRupees, 0);
  assert.equal(dash.wallet.spendableAvailableRupees, 0);
});

test("10. First order below minimum order value earns zero bonus", async () => {
  const { adapter } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );

  const bonus = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_small",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 250, quantity: 1, category: "Halwa" }],
      orderSubtotalRupees: 250,
      paymentStatus: "paid",
      nowMs: BASE_TIME + 1000,
    },
    adapter
  );
  assert.equal(bonus.created, false);
});

test("11. Second order by same referred customer earns zero bonus", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );

  state.orders.set("ord_first", {
    id: "ord_first",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 700,
    delivered_at: new Date(BASE_TIME).toISOString(),
    razorpay_order_id: "order_rzp_f1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_first",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 700, quantity: 1 }],
      orderSubtotalRupees: 700,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const second = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_second",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 1200, quantity: 1 }],
      orderSubtotalRupees: 1200,
      paymentStatus: "paid",
      nowMs: BASE_TIME + DAY_MS,
    },
    adapter
  );
  assert.equal(second.created, false);
});

test("12. Monthly referral reward limit caps and blocks excess bonuses", async () => {
  const { adapter } = createTestEnv({
    settings: {
      referrer_bonus_paise: 10000, // ₹100
      monthly_referral_reward_limit_paise: 15000, // ₹150 monthly cap
      welcome_discount_paise: 0,
    },
  });
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );

  // Referral 1 -> full ₹100
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  const r1 = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_m1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 800, quantity: 1 }],
      orderSubtotalRupees: 800,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(r1.referrerBonusPaise, 10000);

  // Referral 2 -> capped to remaining ₹50
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_C, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  const r2 = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_m2",
      buyerUserId: UID_CUSTOMER_C,
      items: [{ id: "p1", price: 800, quantity: 1 }],
      orderSubtotalRupees: 800,
      paymentStatus: "paid",
      nowMs: BASE_TIME + 1000,
    },
    adapter
  );
  assert.equal(r2.referrerBonusPaise, 5000);
});

test("13. Delivery confirmation starts waiting window without releasing early", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  state.orders.set("ord_del_1", {
    id: "ord_del_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "order_rzp_del_1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_del_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const deliveredAtIso = new Date(BASE_TIME + 2 * DAY_MS).toISOString();
  const delRes = await store.handleOrderDeliveryForReferral(
    { orderId: "ord_del_1", deliveredAtIso },
    adapter
  );
  assert.equal(delRes.updated, true);
  assert.ok(delRes.eligibilityEndsAt);

  // 3 days after delivery (still inside 7-day return window) -> must NOT release!
  const earlySweep = await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 5 * DAY_MS },
    adapter
  );
  assert.equal(earlySweep.releasedCount, 0);

  const dashEarly = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 5 * DAY_MS },
    adapter
  );
  assert.equal(dashEarly.wallet.pendingRupees, 100);
  assert.equal(dashEarly.wallet.availableRupees, 0);
});

test("14. Reward transitions PENDING -> AVAILABLE strictly after delivered_at + waiting_days", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  state.orders.set("ord_rel_1", {
    id: "ord_rel_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 1000,
    delivered_at: null,
    razorpay_order_id: "order_rzp_rel_1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_rel_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      orderSubtotalRupees: 1000,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );
  await store.handleOrderDeliveryForReferral(
    { orderId: "ord_rel_1", deliveredAtIso: new Date(BASE_TIME + 2 * DAY_MS).toISOString() },
    adapter
  );

  // Day 9 (+ 1 minute) = 7 days after delivery -> releases!
  const releaseTime = BASE_TIME + 9 * DAY_MS + 60_000;
  const sweep = await store.processDueReferralReleasesAndExpiries(
    { nowMs: releaseTime },
    adapter
  );
  assert.equal(sweep.releasedCount, 1);

  const dash = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: releaseTime },
    adapter
  );
  assert.equal(dash.wallet.pendingRupees, 0);
  assert.equal(dash.wallet.availableRupees, 100);
  assert.equal(dash.wallet.spendableAvailableRupees, 100);
});

// ---------------------------------------------------------------------------
// SCENARIOS 15–19: CANCELLATION, FULL/PARTIAL REFUND, RTO & IDEMPOTENCY
// ---------------------------------------------------------------------------

test("15. Order cancellation before release cancels pending reward and blocks release", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  state.orders.set("ord_can_1", {
    id: "ord_can_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "cancelled",
    total_amount: 800,
    delivered_at: null,
    razorpay_order_id: "order_rzp_can_1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_can_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 800, quantity: 1 }],
      orderSubtotalRupees: 800,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const cancelRes = await store.handleOrderRefundOrCancellationForReferral(
    { orderId: "ord_can_1", eventType: "cancelled", nowMs: BASE_TIME + DAY_MS },
    adapter
  );
  assert.equal(cancelRes.referralAction, "cancelled");
  assert.equal(cancelRes.reversedPaise, 10000);

  const dash = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 15 * DAY_MS },
    adapter
  );
  assert.equal(dash.wallet.pendingRupees, 0);
  assert.equal(dash.wallet.availableRupees, 0);
  assert.equal(dash.wallet.reversedRupees, 100);
});

test("16. Full refund reverses reward (even after AVAILABLE) and restores buyer's redeemed store credit", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  // Give Buyer B ₹50 existing store credit so we can also verify redemption restore
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_B,
      direction: "CREDIT",
      amountRupees: 50,
      reason: "Test initial buyer store credit",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  // Buyer B reserves & confirms ₹50 on ord_ref_full
  const resv = await store.reserveWalletCreditForCheckout(
    {
      userId: UID_CUSTOMER_B,
      razorpayOrderId: "order_rzp_ref_full",
      requestedRewardRupees: 50,
      subtotalRupees: 1000,
      couponAndOfferDiscountRupees: 0,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(resv.success, true);
  await store.confirmWalletReservation(
    { razorpayOrderId: "order_rzp_ref_full", orderId: "ord_ref_full", nowMs: BASE_TIME },
    adapter
  );

  state.orders.set("ord_ref_full", {
    id: "ord_ref_full",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 1000,
    delivered_at: null,
    razorpay_order_id: "order_rzp_ref_full",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_ref_full",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      orderSubtotalRupees: 1000,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );
  await store.handleOrderDeliveryForReferral(
    { orderId: "ord_ref_full", deliveredAtIso: new Date(BASE_TIME + DAY_MS).toISOString() },
    adapter
  );
  await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 10 * DAY_MS },
    adapter
  );

  // Now full refund occurs -> referrer's ₹100 AVAILABLE credit reversed via immutable DEBIT, buyer's ₹50 restored!
  const refRes = await store.handleOrderRefundOrCancellationForReferral(
    { orderId: "ord_ref_full", eventType: "full_refund", nowMs: BASE_TIME + 11 * DAY_MS },
    adapter
  );
  assert.equal(refRes.referralAction, "reversed");
  assert.equal(refRes.reversedPaise, 10000);
  assert.equal(refRes.buyerRedemptionRestoredPaise, 5000);

  const dashA = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 12 * DAY_MS },
    adapter
  );
  assert.equal(dashA.wallet.availableRupees, 0);

  const dashB = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_B, nowMs: BASE_TIME + 12 * DAY_MS },
    adapter
  );
  // Buyer B's ₹50 store credit is restored!
  assert.equal(dashB.wallet.availableRupees, 50);
});

test("17. Partial refund proportionally adjusts reward and fully reverses if net order < min_first_order", async () => {
  const { adapter, state } = createTestEnv({
    settings: { min_first_order_paise: 50000, referrer_bonus_paise: 10000 },
  });
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );

  state.orders.set("ord_part_1", {
    id: "ord_part_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 1000,
    delivered_at: null,
    razorpay_order_id: "order_rzp_part_1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_part_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      orderSubtotalRupees: 1000,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );

  // 25% partial refund (₹250 of ₹1000 -> net ₹750 >= ₹500 min) => proportional ₹25 adjustment, ₹75 left pending
  const p1 = await store.handleOrderRefundOrCancellationForReferral(
    {
      orderId: "ord_part_1",
      eventType: "partial_refund",
      refundedRupees: 250,
      nowMs: BASE_TIME + DAY_MS,
    },
    adapter
  );
  assert.equal(p1.referralAction, "partially_adjusted");
  assert.equal(p1.reversedPaise, 2500);

  const dashAfterP1 = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 2 * DAY_MS },
    adapter
  );
  assert.equal(dashAfterP1.wallet.pendingRupees, 75);

  // Larger partial refund dropping net order below ₹500 minimum => full reversal!
  const calcDrop = referrals.calculatePartialRefundRewardAdjustment({
    originalOrderSubtotalPaise: 100000,
    totalRefundedPaise: 60000, // net ₹400 < ₹500
    originalRewardPaise: 10000,
    minFirstOrderPaise: 50000,
  });
  assert.equal(calcDrop.action, "full_reverse");
  assert.equal(calcDrop.remainingRewardPaise, 0);
});

test("18. Failed delivery / RTO reverses pending reward", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  state.orders.set("ord_rto_1", {
    id: "ord_rto_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "rto",
    total_amount: 800,
    delivered_at: null,
    razorpay_order_id: "order_rzp_rto_1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_rto_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 800, quantity: 1 }],
      orderSubtotalRupees: 800,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const rtoRes = await store.handleOrderRefundOrCancellationForReferral(
    { orderId: "ord_rto_1", eventType: "failed_delivery", nowMs: BASE_TIME + 3 * DAY_MS },
    adapter
  );
  assert.equal(rtoRes.referralAction, "reversed");
  assert.equal(rtoRes.reversedPaise, 10000);
});

test("19. Duplicate payment, delivery, and release sweep webhooks produce zero duplicates", async () => {
  const { adapter, state } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  state.orders.set("ord_dup_1", {
    id: "ord_dup_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 900,
    delivered_at: null,
    razorpay_order_id: "order_rzp_dup_1",
  });

  const pay1 = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_dup_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );
  const pay2 = await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_dup_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 900, quantity: 1 }],
      orderSubtotalRupees: 900,
      paymentStatus: "paid",
      nowMs: BASE_TIME + 500,
    },
    adapter
  );
  assert.equal(pay1.created, true);
  assert.equal(pay2.duplicate, true);

  const del1 = await store.handleOrderDeliveryForReferral(
    { orderId: "ord_dup_1", deliveredAtIso: new Date(BASE_TIME + DAY_MS).toISOString() },
    adapter
  );
  const del2 = await store.handleOrderDeliveryForReferral(
    { orderId: "ord_dup_1", deliveredAtIso: new Date(BASE_TIME + 2 * DAY_MS).toISOString() },
    adapter
  );
  assert.equal(del1.updated, true);
  assert.equal(del2.duplicate, true);
  assert.equal(del1.eligibilityEndsAt, del2.eligibilityEndsAt);

  const sw1 = await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 12 * DAY_MS },
    adapter
  );
  const sw2 = await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 12 * DAY_MS + 1000 },
    adapter
  );
  assert.equal(sw1.releasedCount, 1);
  assert.equal(sw2.releasedCount, 0);

  // Confirm strictly 1 AVAILABLE REFERRAL_BONUS row (original PENDING row preserved untouched under append-only ledger)
  const availableBonusRows = state.ledger.filter(
    (l) => l.user_id === UID_CUSTOMER_A && l.entry_type === "REFERRAL_BONUS" && l.status === "AVAILABLE"
  );
  assert.equal(availableBonusRows.length, 1);
  const notifKeys = new Set(state.notifications.map((n) => n.idempotency_key));
  assert.equal(notifKeys.size, state.notifications.length);
});

// ---------------------------------------------------------------------------
// SCENARIOS 20–24: STORE CREDIT ONLY, OPT-IN CHECKOUT, CONCURRENCY & EXPIRY
// ---------------------------------------------------------------------------

test("20. Store credit only: zero bank withdrawal pathway and checkout NEVER auto-applies without opt-in", async () => {
  const { adapter } = createTestEnv();
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 250,
      reason: "Test store credit balance",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  // Opt-in = false -> MUST apply ₹0!
  const noOptIn = await store.evaluateCheckoutRewardsForUser(
    {
      userId: UID_CUSTOMER_A,
      useRewards: false,
      subtotalRupees: 1000,
      couponAndOfferDiscountRupees: 0,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(noOptIn.appliedPaise, 0);
  assert.equal(noOptIn.spendableAvailableRupees, 250);

  // UI & API contain zero bank/UPI withdrawal action for referral rewards
  const panelSource = read("components/referrals/ReferralRewardsPanel.tsx");
  assert.match(panelSource, /Store Credit Only/i);
  assert.doesNotMatch(panelSource, /withdraw to bank/i);
});

test("21. Checkout redemption enforces available balance, per-order cap, percentage cap, and eligible categories", async () => {
  const { adapter } = createTestEnv({
    settings: {
      max_redemption_per_order_paise: 30000, // ₹300 cap
      max_redemption_pct_of_order: 25, // 25% cap
      eligible_categories: ["Halwa"],
    },
  });
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 500,
      reason: "Seed balance for cap verification",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  // ₹800 Halwa + ₹400 Pickles (ineligible) -> eligible = ₹800 -> 25% cap = ₹200 (< ₹300 rupee cap, < ₹500 balance)
  const evalEligible = await store.evaluateCheckoutRewardsForUser(
    {
      userId: UID_CUSTOMER_A,
      useRewards: true,
      subtotalRupees: 1200,
      couponAndOfferDiscountRupees: 0,
      items: [
        { id: "p1", price: 800, quantity: 1, category: "Halwa" },
        { id: "p2", price: 400, quantity: 1, category: "Pickles" },
      ],
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(evalEligible.maxRedeemableRupees, 200);
  assert.equal(evalEligible.appliedRupees, 200);

  // Cart with zero eligible category items -> ₹0 applied with explanation
  const evalIneligible = await store.evaluateCheckoutRewardsForUser(
    {
      userId: UID_CUSTOMER_A,
      useRewards: true,
      subtotalRupees: 600,
      couponAndOfferDiscountRupees: 0,
      items: [{ id: "p2", price: 600, quantity: 1, category: "Pickles" }],
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(evalIneligible.appliedRupees, 0);
  assert.ok(evalIneligible.error);
});

test("22. Concurrent checkout redemption race cannot double-spend wallet or cause negative balance", async () => {
  const { adapter } = createTestEnv();
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 100,
      reason: "Concurrency race seed",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const [r1, r2] = await Promise.all([
    store.reserveWalletCreditForCheckout(
      {
        userId: UID_CUSTOMER_A,
        razorpayOrderId: "order_race_1",
        requestedRewardRupees: 100,
        subtotalRupees: 1000,
        couponAndOfferDiscountRupees: 0,
        items: [{ id: "p1", price: 1000, quantity: 1 }],
        nowMs: BASE_TIME,
      },
      adapter
    ),
    store.reserveWalletCreditForCheckout(
      {
        userId: UID_CUSTOMER_A,
        razorpayOrderId: "order_race_2",
        requestedRewardRupees: 100,
        subtotalRupees: 1000,
        couponAndOfferDiscountRupees: 0,
        items: [{ id: "p1", price: 1000, quantity: 1 }],
        nowMs: BASE_TIME,
      },
      adapter
    ),
  ]);

  const successes = [r1, r2].filter((r) => r.success);
  const failures = [r1, r2].filter((r) => !r.success);
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);

  const dash = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME },
    adapter
  );
  assert.equal(dash.wallet.reservedRupees, 100);
  assert.equal(dash.wallet.spendableAvailableRupees, 0);
});

test("23. Payment cancellation / failure releases checkout reservation immediately back to spendable balance", async () => {
  const { adapter } = createTestEnv();
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 150,
      reason: "Reservation release test",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const resv = await store.reserveWalletCreditForCheckout(
    {
      userId: UID_CUSTOMER_A,
      razorpayOrderId: "order_cancel_rzp",
      requestedRewardRupees: 150,
      subtotalRupees: 1000,
      couponAndOfferDiscountRupees: 0,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(resv.success, true);

  const rel = await store.releaseWalletReservation(
    { razorpayOrderId: "order_cancel_rzp", reason: "Payment failed", nowMs: BASE_TIME + 5000 },
    adapter
  );
  assert.equal(rel.released, true);

  const dash = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 6000 },
    adapter
  );
  assert.equal(dash.wallet.reservedRupees, 0);
  assert.equal(dash.wallet.spendableAvailableRupees, 150);
});

test("24. Reward expiry (AVAILABLE -> EXPIRED) and deduplicated 7-day expiry reminder", async () => {
  const { adapter, state } = createTestEnv({
    settings: { reward_expiry_days: 30 },
  });
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 120,
      reason: "Expiry lifecycle seed",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  // Day 25 (5 days before expiry) -> sends 1 expiring_soon reminder
  const remind1 = await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 25 * DAY_MS },
    adapter
  );
  const remind2 = await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 25 * DAY_MS + 1000 },
    adapter
  );
  assert.equal(remind1.expiryRemindersSent, 1);
  assert.equal(remind2.expiryRemindersSent, 0);

  // Day 31 (past 30-day validity) -> expires entry!
  const expSweep = await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 31 * DAY_MS },
    adapter
  );
  assert.equal(expSweep.expiredEntriesCount, 1);

  const dash = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME + 31 * DAY_MS },
    adapter
  );
  assert.equal(dash.wallet.availableRupees, 0);
  assert.equal(dash.wallet.expiredRupees, 120);
  assert.ok(state.notifications.some((n) => n.event_type === "reward_expiring_soon"));
});

// ---------------------------------------------------------------------------
// SCENARIOS 25–28: SELLER COMMISSION ISOLATION, ACCOUNTING, ADMIN AUDIT & RBAC
// ---------------------------------------------------------------------------

test("25. Seller commission & earnings (buildSellerSuborders) are NEVER reduced by platform-funded referral rewards", async () => {
  const items = [
    {
      id: "prod_partner_1",
      name: "Madugula Halwa 1kg",
      price: 1000,
      quantity: 1,
      owner_id: UID_PARTNER_A,
    },
  ];

  // Order WITHOUT referral reward redemption
  const withoutReward = multiSeller.buildSellerSuborders({
    parentOrderId: "ord_no_reward",
    items,
    totalShippingAmount: 80,
    sellerFundedDiscountTotal: 0,
    platformFundedDiscountTotal: 0,
  });

  // Order WITH ₹200 SWAMY FOODS platform-funded referral reward credit
  const withReward = multiSeller.buildSellerSuborders({
    parentOrderId: "ord_with_reward",
    items,
    totalShippingAmount: 80,
    sellerFundedDiscountTotal: 0,
    platformFundedDiscountTotal: 200,
  });

  assert.equal(withoutReward.length, 1);
  assert.equal(withReward.length, 1);
  assert.equal(withReward[0].gross_amount, withoutReward[0].gross_amount);
  assert.equal(withReward[0].commission_amount, withoutReward[0].commission_amount);
  assert.equal(withReward[0].net_seller_payable, withoutReward[0].net_seller_payable);

  // Verify Razorpay notes helper preserves 15-key budget by encoding rw=<paise> in quote_meta
  const meta = store.appendRewardPaiseToQuoteMeta("src=shiprocket|zone=AP", 20000);
  assert.equal(store.parseRewardPaiseFromQuoteMeta(meta), 20000);
});

test("26. Financial accounting report separates marketing expense, liabilities, redemptions & net contribution", async () => {
  const { adapter, state } = createTestEnv({
    settings: { referrer_bonus_paise: 10000, welcome_discount_paise: 5000 },
  });
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_B, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  state.orders.set("ord_acc_1", {
    id: "ord_acc_1",
    user_id: UID_CUSTOMER_B,
    payment_status: "paid",
    order_status: "delivered",
    total_amount: 1000,
    delivered_at: null,
    razorpay_order_id: "order_rzp_acc_1",
  });
  await store.recordPendingFirstOrderReward(
    {
      orderId: "ord_acc_1",
      buyerUserId: UID_CUSTOMER_B,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      orderSubtotalRupees: 1000,
      paymentStatus: "paid",
      nowMs: BASE_TIME,
    },
    adapter
  );
  await store.handleOrderDeliveryForReferral(
    { orderId: "ord_acc_1", deliveredAtIso: new Date(BASE_TIME + DAY_MS).toISOString() },
    adapter
  );
  await store.processDueReferralReleasesAndExpiries(
    { nowMs: BASE_TIME + 10 * DAY_MS },
    adapter
  );

  // Customer A redeems ₹60 of their ₹100 store credit
  await store.reserveWalletCreditForCheckout(
    {
      userId: UID_CUSTOMER_A,
      razorpayOrderId: "order_rzp_acc_redeem",
      requestedRewardRupees: 60,
      subtotalRupees: 800,
      couponAndOfferDiscountRupees: 0,
      items: [{ id: "p1", price: 800, quantity: 1 }],
      nowMs: BASE_TIME + 11 * DAY_MS,
    },
    adapter
  );
  await store.confirmWalletReservation(
    {
      razorpayOrderId: "order_rzp_acc_redeem",
      orderId: "ord_acc_2",
      nowMs: BASE_TIME + 11 * DAY_MS,
    },
    adapter
  );

  const overview = await store.getAdminReferralOverview(
    { nowMs: BASE_TIME + 12 * DAY_MS },
    adapter
  );
  const f = overview.financialReport;
  assert.equal(f.totalRewardsCreatedRupees, 150); // ₹100 bonus + ₹50 welcome
  assert.equal(f.pendingLiabilityRupees, 0);
  assert.equal(f.redeemedRewardsRupees, 60);
  assert.equal(f.availableLiabilityRupees, 90); // ₹150 - ₹60
  assert.equal(f.referralMarketingExpenseRupees, 150);
  assert.equal(f.referralAttributedSalesRupees, 1000);
  assert.equal(f.netReferralContributionRupees, 850);
});

test("27. Admin audited settings update, fraud suspension, and manual credit/debit enforcement", async () => {
  const { adapter, state } = createTestEnv();

  // Settings update rejected without confirmation
  const unconfirmed = await store.updateReferralSettings(
    {
      updates: { referrer_bonus_paise: 15000 },
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      confirmed: false,
    },
    adapter
  );
  assert.equal(unconfirmed.success, false);

  // Confirmed settings update succeeds and logs audit event
  const confirmed = await store.updateReferralSettings(
    {
      updates: { referrer_bonus_paise: 15000, reward_release_waiting_days: 10 },
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      reason: "Increase bonus for Sankranti campaign",
      confirmed: true,
    },
    adapter
  );
  assert.equal(confirmed.success, true);
  assert.equal(confirmed.settings.referrer_bonus_paise, 15000);
  assert.equal(confirmed.settings.reward_release_waiting_days, 10);

  // Manual debit blocked if short reason or exceeds spendable balance
  await store.getOrCreateReferralAccount({ userId: UID_CUSTOMER_A }, adapter);
  const badReason = await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 100,
      reason: "no",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
    },
    adapter
  );
  assert.equal(badReason.success, false);

  const overdraft = await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "DEBIT",
      amountRupees: 50,
      reason: "Attempting overdraft debit",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
    },
    adapter
  );
  assert.equal(overdraft.success, false);

  // Credit ₹100 then suspend account -> blocks checkout redemption!
  await store.adminAdjustReward(
    {
      targetUserId: UID_CUSTOMER_A,
      direction: "CREDIT",
      amountRupees: 100,
      reason: "Verified goodwill store credit",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );
  const susp = await store.adminSuspendReferralAccount(
    {
      targetUserId: UID_CUSTOMER_A,
      suspend: true,
      reason: "Suspicious circular order review",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
    },
    adapter
  );
  assert.equal(susp.success, true);

  const blockedCheckout = await store.reserveWalletCreditForCheckout(
    {
      userId: UID_CUSTOMER_A,
      razorpayOrderId: "order_rzp_suspended",
      requestedRewardRupees: 50,
      subtotalRupees: 1000,
      couponAndOfferDiscountRupees: 0,
      items: [{ id: "p1", price: 1000, quantity: 1 }],
      nowMs: BASE_TIME,
    },
    adapter
  );
  assert.equal(blockedCheckout.success, false);
  assert.ok(state.auditEvents.length >= 3);
});

test("28. Strict RBAC, Owner Isolation & Route Security Guards across all Referral APIs", async () => {
  // Verify user A cannot see user B's referrals/ledger, and Partner A cannot see Partner B's
  const { adapter } = createTestEnv();
  const { account: accA } = await store.getOrCreateReferralAccount(
    { userId: UID_CUSTOMER_A },
    adapter
  );
  await store.captureReferralAttribution(
    { referredUserId: UID_CUSTOMER_C, referralCode: accA.referral_code, nowMs: BASE_TIME },
    adapter
  );
  await store.adminAdjustReward(
    {
      targetUserId: UID_PARTNER_A,
      direction: "CREDIT",
      amountRupees: 300,
      reason: "Partner A referral credit",
      adminUserId: UID_ADMIN,
      adminEmail: "admin@swamyfoods.co.in",
      nowMs: BASE_TIME,
    },
    adapter
  );

  const dashCustomerA = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_A, nowMs: BASE_TIME },
    adapter
  );
  const dashCustomerB = await store.getUserReferralDashboard(
    { userId: UID_CUSTOMER_B, nowMs: BASE_TIME },
    adapter
  );
  assert.equal(dashCustomerA.referrals.length, 1);
  assert.equal(dashCustomerB.referrals.length, 0);

  const dashPartnerA = await store.getUserReferralDashboard(
    { userId: UID_PARTNER_A, requestedMode: "business_partner", nowMs: BASE_TIME },
    adapter
  );
  const dashPartnerB = await store.getUserReferralDashboard(
    { userId: UID_PARTNER_B, requestedMode: "business_partner", nowMs: BASE_TIME },
    adapter
  );
  assert.equal(dashPartnerA.wallet.availableRupees, 300);
  assert.equal(dashPartnerB.wallet.availableRupees, 0);

  // Source-level verification of auth & RBAC guards on all 5 new API routes
  const meRoute = read("app/api/referrals/me/route.ts");
  assert.match(meRoute, /getVerifiedUser/);
  assert.match(meRoute, /status:\s*401/);
  assert.match(meRoute, /auth\.user\.id/);

  const attrRoute = read("app/api/referrals/attribute/route.ts");
  assert.match(attrRoute, /getVerifiedUser/);
  assert.match(attrRoute, /status:\s*401/);

  const relRoute = read("app/api/referrals/wallet/release-reservation/route.ts");
  assert.match(relRoute, /getVerifiedUser/);
  assert.match(relRoute, /reservation\.user_id !== auth\.user\.id/);

  const adminRoute = read("app/api/admin/referrals/route.ts");
  assert.match(adminRoute, /requireAdmin/);

  const lifecycleRoute = read("app/api/referrals/lifecycle/route.ts");
  assert.match(lifecycleRoute, /requireAdmin/);
  assert.match(lifecycleRoute, /x-referral-cron-secret/i);

  // Verify SQL migration includes strict RLS & SECURITY DEFINER RPCs
  const sql = read("database/migrations/20261201_referral_programme_rewards_wallet.sql");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /sf_reserve_reward_balance/i);
  assert.match(sql, /sf_confirm_reward_reservation/i);
  assert.match(sql, /sf_release_reward_reservation/i);
});
