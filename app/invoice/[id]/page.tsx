import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { verifyInvoiceToken } from "@/lib/invoice-token";
import PrintPageButton from "@/components/ui/PrintPageButton";
import {
  LANGUAGE_COOKIE_NAME,
  formatLocalizedCurrency,
  formatLocalizedDateTime,
  getDictionary,
  getLocalizedOrderStatusLabel,
  getLocalizedPaymentStatusLabel,
  getLocalizedProductContent,
  getLocalizedWeightLabel,
  normalizeLocale,
} from "@/lib/i18n";
import { resolveCouponDisplayName } from "@/lib/coupons";

type InvoicePageProps = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{
    token?: string;
  }>;
};

export default async function InvoicePage({
  params,
  searchParams,
}: InvoicePageProps) {
  const { id } = await params;
  const { token } = await searchParams;

  if (!id || !token) {
    notFound();
  }

  const validToken = verifyInvoiceToken(id, token);

  if (!validToken) {
    notFound();
  }

  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !order) {
    notFound();
  }

  let storeSettings: {
    business_name?: string | null;
    legal_entity_name?: string | null;
    gstin?: string | null;
    fssai_license?: string | null;
    support_email?: string | null;
    support_phone?: string | null;
    business_address?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
    invoice_footer_note?: string | null;
  } | null = null;

  try {
    const { data: settingsRow } = await supabaseAdmin
      .from("sf_store_settings")
      .select(
        "business_name, legal_entity_name, gstin, fssai_license, support_email, support_phone, business_address, city, state, pincode, invoice_footer_note"
      )
      .eq("id", "default")
      .maybeSingle();
    if (settingsRow) {
      storeSettings = settingsRow;
    }
  } catch {
    // Table may not be migrated yet; omit optional GST/FSSAI fields rather than fabricating them.
  }

  const cookieStore = await cookies();
  const locale = normalizeLocale(cookieStore.get(LANGUAGE_COOKIE_NAME)?.value);
  const dict = getDictionary(locale);

  const items: Array<{
    id?: string | number | null;
    name?: string | null;
    price?: number | string | null;
    quantity?: number | string | null;
    q?: number | string | null;
  }> = Array.isArray(order.items) ? order.items : [];
  const totalAmount = Number(order.total_amount || 0);
  const calculatedSubtotal = items.reduce(
    (sum: number, item) =>
      sum + Number(item.price || 0) * Number(item.quantity ?? item.q ?? 1),
    0
  );
  const subtotalAmount =
    order.subtotal_amount !== null &&
    order.subtotal_amount !== undefined &&
    order.subtotal_amount !== ""
      ? Number(order.subtotal_amount)
      : calculatedSubtotal;
  const discountAmount = Number(order.discount_amount || 0);
  const shippingAmount =
    order.shipping_amount !== null &&
    order.shipping_amount !== undefined &&
    order.shipping_amount !== ""
      ? Number(order.shipping_amount)
      : null;
  const packagingCharge = Number(order.shipping_details?.packaging_charge || 0);
  const totalWeightGrams = Number(order.total_weight_grams || 0);
  const shippingZone =
    order.shipping_zone || order.shipping_details?.zone_name || null;

  const orderDate = formatLocalizedDateTime(order.created_at, locale);

  return (
    <main className="min-h-screen bg-gray-100 px-4 py-8 print:bg-white print:p-0">
      <div className="mx-auto mb-5 flex max-w-4xl justify-end print:hidden">
        <PrintPageButton label={dict.invoice.printButton} />
      </div>

      <div className="mx-auto max-w-4xl overflow-hidden rounded-xl bg-white shadow-xl print:rounded-none print:shadow-none">
        <div className="border-b-2 border-green-700 px-8 py-7">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div>
              <h1 className="text-4xl font-extrabold tracking-tight text-green-700">
                {storeSettings?.business_name || dict.common.brandName}
              </h1>

              <p className="mt-1 text-gray-500">
                {storeSettings?.legal_entity_name || dict.invoice.subtitle}
              </p>

              {storeSettings?.business_address && (
                <p className="mt-2 max-w-sm text-xs text-gray-500">
                  {[
                    storeSettings.business_address,
                    storeSettings.city,
                    storeSettings.state,
                    storeSettings.pincode,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              )}

              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                {storeSettings?.gstin && (
                  <span>
                    <strong>GSTIN:</strong> {storeSettings.gstin}
                  </span>
                )}
                {storeSettings?.fssai_license && (
                  <span>
                    <strong>FSSAI:</strong> {storeSettings.fssai_license}
                  </span>
                )}
                {storeSettings?.support_phone && (
                  <span>
                    <strong>Support:</strong> {storeSettings.support_phone}
                  </span>
                )}
                {storeSettings?.support_email && (
                  <span>{storeSettings.support_email}</span>
                )}
              </div>

              {!storeSettings?.business_address && (
                <p className="mt-3 text-xs text-gray-400">
                  {dict.home.trustOrderManagement}
                </p>
              )}
            </div>

            <div className="text-right">
              <h2 className="text-2xl font-bold text-gray-800">
                {dict.invoice.title}
              </h2>

              <p className="mt-2 text-sm text-gray-600">
                {dict.invoice.invoiceIdLabel}
              </p>

              <p className="break-all font-mono text-sm font-semibold">
                {order.id}
              </p>

              <p className="mt-2 text-sm text-gray-500">{orderDate}</p>
            </div>
          </div>
        </div>

        <div className="grid gap-5 px-8 py-6 md:grid-cols-2">
          <div className="rounded-lg border p-5">
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-gray-400">
              {dict.invoice.customerHeading}
            </p>

            <h3 className="text-lg font-bold text-gray-900">
              {order.customer_name}
            </h3>

            <p className="mt-2 text-sm text-gray-600">
              {dict.invoice.mobileLabel} {order.customer_mobile}
            </p>
          </div>

          <div className="rounded-lg border p-5">
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-gray-400">
              {dict.invoice.deliveryAddressHeading}
            </p>

            <p className="text-sm leading-6 text-gray-800">
              {order.customer_address || order.address}
              <br />
              {order.customer_city || order.city},{" "}
              {order.customer_state || order.state}
              <br />
              {dict.invoice.pinLabel} {order.customer_pincode || order.pincode}
            </p>
          </div>
        </div>

        <div className="px-8 pb-5">
          <div className="flex flex-wrap gap-3">
            <span className="inline-flex items-center gap-2 rounded-full bg-green-100 px-4 py-2 text-sm font-semibold text-green-800">
              ✓ {dict.invoice.paymentLabel}{" "}
              {getLocalizedPaymentStatusLabel(order.payment_status, dict)}
            </span>

            <span className="inline-flex items-center gap-2 rounded-full bg-blue-100 px-4 py-2 text-sm font-semibold text-blue-800">
              {dict.invoice.orderLabel}{" "}
              {getLocalizedOrderStatusLabel(order.order_status, dict)}
            </span>

            {totalWeightGrams > 0 && (
              <span className="inline-flex items-center gap-2 rounded-full bg-stone-100 px-4 py-2 text-sm font-semibold text-stone-700">
                {dict.invoice.shipmentWeight}:{" "}
                {getLocalizedWeightLabel(totalWeightGrams, locale)}
              </span>
            )}

            {shippingZone && (
              <span className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900">
                {dict.invoice.deliveryZone}: {shippingZone}
              </span>
            )}
          </div>
        </div>

        <div className="px-8">
          <div className="overflow-hidden rounded-lg border">
            <div className="grid grid-cols-12 border-b bg-gray-50 px-4 py-3 text-xs font-bold uppercase text-gray-500">
              <div className="col-span-5">{dict.invoice.colProduct}</div>
              <div className="col-span-2 text-center">{dict.invoice.colQty}</div>
              <div className="col-span-2 text-right">{dict.invoice.colPrice}</div>
              <div className="col-span-3 text-right">{dict.invoice.colTotal}</div>
            </div>

            {items.map((item, index: number) => {
              const quantity = Number(item.quantity ?? item.q ?? 1);
              const price = Number(item.price ?? 0);
              const itemTotal = price * quantity;
              const localizedName = getLocalizedProductContent(
                { name: item.name },
                locale
              ).name;

              return (
                <div
                  key={index}
                  className="grid grid-cols-12 items-center border-b px-4 py-4 last:border-b-0"
                >
                  <div className="col-span-5">
                    <p className="font-semibold text-gray-900">
                      {localizedName || "Product"}
                    </p>

                    {item.id && (
                      <p className="mt-1 text-xs text-gray-400">
                        ID: {item.id}
                      </p>
                    )}
                  </div>

                  <div className="col-span-2 text-center text-gray-700">
                    {quantity}
                  </div>

                  <div className="col-span-2 text-right text-gray-700">
                    {formatLocalizedCurrency(price, locale)}
                  </div>

                  <div className="col-span-3 text-right font-semibold">
                    {formatLocalizedCurrency(itemTotal, locale)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="px-8 py-6">
          <div className="flex justify-end">
            <div className="w-full space-y-2 md:w-80">
              <div className="flex justify-between py-1 text-sm text-gray-600">
                <span>{dict.invoice.subtotal}</span>
                <span>{formatLocalizedCurrency(subtotalAmount, locale)}</span>
              </div>

              {discountAmount > 0 && (
                <div className="flex justify-between py-1 text-sm text-emerald-700">
                  <span>
                    {dict.invoice.discount}
                    {order.coupon_code
                      ? ` (${resolveCouponDisplayName({ code: order.coupon_code })})`
                      : ""}
                  </span>
                  <span>
                    −{formatLocalizedCurrency(discountAmount, locale)}
                  </span>
                </div>
              )}

              {packagingCharge > 0 && (
                <div className="flex justify-between py-1 text-sm text-gray-600">
                  <span>{dict.invoice.giftPackaging}</span>
                  <span>{formatLocalizedCurrency(packagingCharge, locale)}</span>
                </div>
              )}

              {shippingAmount !== null && (
                <div className="flex justify-between py-1 text-sm text-gray-600">
                  <span>{dict.invoice.deliveryCharge}</span>
                  <span>
                    {shippingAmount === 0
                      ? dict.common.free
                      : formatLocalizedCurrency(shippingAmount, locale)}
                  </span>
                </div>
              )}

              <div className="my-2 border-t" />

              <div className="flex items-center justify-between py-2">
                <span className="text-lg font-bold">
                  {dict.invoice.totalAmount}
                </span>

                <span className="text-3xl font-extrabold text-green-700">
                  {formatLocalizedCurrency(totalAmount, locale)}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="mx-8 mb-7 rounded-lg border bg-gray-50 p-5">
          <h3 className="mb-4 font-bold text-gray-800">
            {dict.invoice.paymentReference}
          </h3>

          <div className="grid gap-4 text-sm md:grid-cols-2">
            <div>
              <p className="text-gray-500">{dict.invoice.paymentLabel}</p>

              <p className="mt-1 font-semibold text-green-700">
                {getLocalizedPaymentStatusLabel(order.payment_status, dict)}
              </p>
            </div>

            <div>
              <p className="text-gray-500">{dict.invoice.orderLabel}</p>

              <p className="mt-1 font-semibold text-blue-700">
                {getLocalizedOrderStatusLabel(order.order_status, dict)}
              </p>
            </div>

            <div>
              <p className="text-gray-500">Razorpay Payment ID</p>

              <p className="mt-1 break-all font-mono text-xs">
                {order.razorpay_payment_id || "-"}
              </p>
            </div>

            <div>
              <p className="text-gray-500">Razorpay Order ID</p>

              <p className="mt-1 break-all font-mono text-xs">
                {order.razorpay_order_id || "-"}
              </p>
            </div>
          </div>
        </div>

        <div className="border-t px-8 py-6 text-center">
          <p className="font-semibold text-gray-800">
            {storeSettings?.invoice_footer_note || dict.invoice.thankYouNote}
          </p>
          <p className="mt-1 text-xs text-gray-400">
            www.swamyfoods.co.in
          </p>
        </div>
      </div>

      <style>{`
        @media print {
          @page {
            size: A4;
            margin: 12mm;
          }

          body {
            background: white !important;
          }

          button {
            display: none !important;
          }

          .shadow-xl {
            box-shadow: none !important;
          }
        }
      `}</style>
    </main>
  );
}
