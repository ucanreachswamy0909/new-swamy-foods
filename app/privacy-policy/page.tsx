import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronDown,
  Globe,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
} from "lucide-react";
import Header from "@/components/layout/Header";
import SiteFooter from "@/components/layout/SiteFooter";

const EFFECTIVE_DATE = "November 20, 2026";
const LAST_UPDATED = "November 20, 2026";
const WHATSAPP_URL =
  "https://wa.me/918328284650?text=" +
  encodeURIComponent(
    "Hello SWAMY FOODS, I have a question regarding your Privacy Policy."
  );

export const metadata: Metadata = {
  title: "Privacy Policy | SWAMY FOODS",
  description:
    "Read the Privacy Policy for SWAMY FOODS (https://www.swamyfoods.co.in) covering customer accounts, orders, Razorpay payments, Supabase storage, cookies, and contact details.",
  alternates: {
    canonical: "https://www.swamyfoods.co.in/privacy-policy",
  },
  openGraph: {
    title: "Privacy Policy | SWAMY FOODS",
    description:
      "How SWAMY FOODS collects, uses, stores, and protects customer information for online food and Madugula Halwa orders.",
    url: "https://www.swamyfoods.co.in/privacy-policy",
    type: "website",
  },
};

const SECTIONS = [
  { id: "introduction", number: "01", title: "Introduction & Business Information" },
  { id: "information-collected", number: "02", title: "Information We Collect" },
  { id: "how-we-use", number: "03", title: "How We Use Customer Information" },
  { id: "payment-information", number: "04", title: "Payment Information" },
  { id: "sharing-of-information", number: "05", title: "Sharing of Information" },
  { id: "cookies-and-storage", number: "06", title: "Cookies & Similar Technologies" },
  { id: "data-security", number: "07", title: "Data Security" },
  { id: "retention-and-deletion", number: "08", title: "Data Retention & Deletion" },
  { id: "customer-rights", number: "09", title: "Customer Rights & Requests" },
  { id: "childrens-privacy", number: "10", title: "Children's Privacy" },
  { id: "third-party-services", number: "11", title: "Third-Party Services & Links" },
  { id: "policy-changes", number: "12", title: "Changes to This Privacy Policy" },
  { id: "contact-information", number: "13", title: "Contact Information" },
] as const;

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#fffaf0] text-[#2c160d]">
      <Header />

      {/* Editorial Header Band */}
      <section className="border-b-4 border-amber-400 bg-emerald-950 text-amber-50">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-amber-300">
              SWAMY FOODS · LEGAL &amp; PRIVACY
            </p>
            <h1 className="mt-3 font-serif text-3xl font-black tracking-tight text-white sm:text-5xl">
              Privacy Policy
            </h1>
            <p className="mt-4 text-base leading-7 text-emerald-100/90 sm:text-lg">
              This Privacy Policy explains how SWAMY FOODS collects, uses,
              stores, and shares information when you visit or place an order on{" "}
              <a
                href="https://www.swamyfoods.co.in"
                className="font-semibold text-amber-300 underline decoration-amber-300/60 underline-offset-4 hover:text-amber-200"
              >
                https://www.swamyfoods.co.in
              </a>
              .
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-emerald-800/80 pt-5 text-xs font-medium text-emerald-100/90 sm:text-sm">
              <span>
                <strong className="font-bold text-amber-300">
                  Effective Date:
                </strong>{" "}
                {EFFECTIVE_DATE}
              </span>
              <span aria-hidden="true" className="text-emerald-600">
                ·
              </span>
              <span>
                <strong className="font-bold text-amber-300">
                  Last Updated:
                </strong>{" "}
                {LAST_UPDATED}
              </span>
              <span aria-hidden="true" className="text-emerald-600">
                ·
              </span>
              <span>Madugula, Andhra Pradesh, India</span>
            </div>
          </div>
        </div>
      </section>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 lg:py-14">
        {/* Mobile Table of Contents */}
        <details className="mb-8 rounded-2xl border border-amber-200 bg-white p-4 shadow-sm lg:hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-bold text-emerald-950">
            <span>Jump to a section (13 sections)</span>
            <ChevronDown className="h-4 w-4 text-emerald-800" aria-hidden="true" />
          </summary>
          <nav aria-label="Privacy policy sections" className="mt-4 border-t border-amber-100 pt-3">
            <ol className="grid gap-2 sm:grid-cols-2">
              {SECTIONS.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="flex items-baseline gap-2 rounded-lg px-2 py-1.5 text-sm text-[#4a2b1d] hover:bg-amber-50 hover:text-emerald-900"
                  >
                    <span className="font-mono text-xs font-bold text-amber-700">
                      {section.number}
                    </span>
                    <span>{section.title}</span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </details>

        <div className="grid gap-10 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-start">
          {/* Desktop Sticky Table of Contents */}
          <aside className="hidden lg:sticky lg:top-6 lg:block">
            <div className="rounded-2xl border border-amber-200/90 bg-white p-5 shadow-sm">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-900">
                Contents
              </p>
              <nav aria-label="Privacy policy sections" className="mt-4">
                <ol className="space-y-1">
                  {SECTIONS.map((section) => (
                    <li key={section.id}>
                      <a
                        href={`#${section.id}`}
                        className="group flex items-baseline gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-[#4a2b1d] transition-colors hover:bg-amber-50 hover:text-emerald-950"
                      >
                        <span className="font-mono text-[11px] font-bold text-amber-700/90 group-hover:text-emerald-900">
                          {section.number}
                        </span>
                        <span className="leading-snug">{section.title}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>

              <div className="mt-5 border-t border-amber-100 pt-4 text-xs leading-5 text-[#5c3a29]">
                <p className="font-bold text-emerald-950">Need assistance?</p>
                <p className="mt-1">
                  Reach our team via the{" "}
                  <Link
                    href="/contact"
                    className="font-semibold text-emerald-900 underline underline-offset-2 hover:text-amber-700"
                  >
                    Contact page
                  </Link>{" "}
                  or WhatsApp support.
                </p>
              </div>
            </div>
          </aside>

          {/* Main Legal Document */}
          <article className="rounded-2xl border border-amber-200/90 bg-white px-5 py-8 shadow-sm sm:px-9 sm:py-11">
            {/* At-a-Glance Summary Strip */}
            <div className="mb-10 rounded-xl border border-emerald-900/15 bg-emerald-950/[0.03] p-5">
              <div className="flex items-start gap-3">
                <ShieldCheck
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-900"
                  aria-hidden="true"
                />
                <div className="space-y-1.5 text-sm leading-6 text-[#3d2317]">
                  <p className="font-bold text-emerald-950">
                    Key Privacy Commitments at a Glance
                  </p>
                  <p>
                    We collect only the information needed to run customer
                    accounts, calculate shipping, verify payments, and deliver
                    your Madugula Halwa and food orders. Online payments are
                    processed by Razorpay—SWAMY FOODS never collects or stores
                    your card numbers, CVV, UPI PINs, or banking passwords. We
                    do not sell customer personal information to third-party
                    advertisers.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-12 text-[15px] leading-7 text-[#3d2317]">
              {/* Section 1 */}
              <section id="introduction" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 01
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Introduction and Business Information
                </h2>
                <div className="mt-4 space-y-3">
                  <p>
                    Welcome to <strong>SWAMY FOODS</strong> (
                    <a
                      href="https://www.swamyfoods.co.in"
                      className="font-semibold text-emerald-900 underline decoration-emerald-900/40 underline-offset-2 hover:text-amber-800"
                    >
                      https://www.swamyfoods.co.in
                    </a>
                    ), an online food and traditional Madugula Halwa e-commerce
                    store operating and dispatching orders from{" "}
                    <strong>
                      Madugula, Anakapalli District, Andhra Pradesh — 531027,
                      India
                    </strong>
                    .
                  </p>
                  <p>
                    We respect your privacy and are committed to handling your
                    personal information transparently and responsibly. This
                    Privacy Policy describes what information we collect from
                    website visitors, retail customers, and business partners,
                    how we use and protect that information, the service
                    providers involved in operating our store, and the choices
                    available to you.
                  </p>
                  <p>
                    By accessing or using{" "}
                    <strong>https://www.swamyfoods.co.in</strong>, creating an
                    account, or placing an order, you acknowledge the practices
                    described in this Privacy Policy.
                  </p>
                </div>
              </section>

              <hr className="border-amber-100" />

              {/* Section 2 */}
              <section id="information-collected" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 02
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Information We Collect
                </h2>
                <p className="mt-4">
                  We collect personal and technical information directly from
                  you when you register, sign in, save an address, place an
                  order, submit a review, apply as a business partner, or browse
                  the store:
                </p>

                <dl className="mt-5 space-y-4">
                  <div className="rounded-xl border border-amber-100 bg-[#fffdf8] p-4">
                    <dt className="font-bold text-emerald-950">
                      1. Account and Authentication Information
                    </dt>
                    <dd className="mt-1.5 text-sm leading-6">
                      When you create an account or sign in, we collect your
                      full name, email address, and password (when registering
                      with email and password), or your mobile phone number
                      (when signing in with Mobile OTP). If you choose to sign
                      in using Google OAuth, Google shares basic profile
                      information such as your name and email address with our
                      authentication provider (Supabase Auth). We also maintain
                      your account profile record, including your user ID,
                      account role (retail customer, business partner, or
                      administrator), business name (for partners), active
                      account status, and preferred display language.
                    </dd>
                  </div>

                  <div className="rounded-xl border border-amber-100 bg-[#fffdf8] p-4">
                    <dt className="font-bold text-emerald-950">
                      2. Delivery and Saved Address Information
                    </dt>
                    <dd className="mt-1.5 text-sm leading-6">
                      When you place an order or save an address in your
                      account, we collect the recipient name, 10-digit mobile
                      number, street address, city, state, 6-digit Indian PIN
                      code, optional address label (such as Home or Work), and
                      your default-address selection.
                    </dd>
                  </div>

                  <div className="rounded-xl border border-amber-100 bg-[#fffdf8] p-4">
                    <dt className="font-bold text-emerald-950">
                      3. Order and Transaction Details
                    </dt>
                    <dd className="mt-1.5 text-sm leading-6">
                      We record the products you order, pack weights or
                      variants, quantities, packaging choice (standard or gift
                      packaging), any coupon code applied, item subtotal,
                      discount amount, calculated shipping charge, total payable
                      amount, order status, payment status, and Razorpay
                      transaction reference IDs.
                    </dd>
                  </div>

                  <div className="rounded-xl border border-amber-100 bg-[#fffdf8] p-4">
                    <dt className="font-bold text-emerald-950">
                      4. Customer Reviews
                    </dt>
                    <dd className="mt-1.5 text-sm leading-6">
                      If you choose to submit a product review while signed in,
                      we store your display name, star rating, review title,
                      review comment, and linked user ID. Reviews remain hidden
                      until moderated and approved by an administrator.
                    </dd>
                  </div>

                  <div className="rounded-xl border border-amber-100 bg-[#fffdf8] p-4">
                    <dt className="font-bold text-emerald-950">
                      5. Business Partner Applications &amp; Voluntary Partner
                      Check-In
                    </dt>
                    <dd className="mt-1.5 text-sm leading-6">
                      Individuals applying as business partners provide their
                      name, business name, food category, email address, phone
                      number, city, state, PIN code, optional product
                      description, and optional FSSAI details. Active business
                      partners also have an optional feature to submit a
                      one-time location check-in (latitude, longitude, accuracy
                      in metres, timestamp, and browser user-agent) only after
                      explicitly checking a consent box and granting browser
                      permission. Retail customers are never prompted for GPS
                      location, and the website does not perform continuous or
                      background location tracking.
                    </dd>
                  </div>

                  <div className="rounded-xl border border-amber-100 bg-[#fffdf8] p-4">
                    <dt className="font-bold text-emerald-950">
                      6. Website Usage and Security Technical Information
                    </dt>
                    <dd className="mt-1.5 text-sm leading-6">
                      To protect accounts and understand basic storefront
                      activity, our server records selected interaction and
                      security events—such as login attempts, sign-outs, page
                      views, product views, search queries, and add-to-cart or
                      buy-now actions—along with the page route, timestamp, your
                      user ID (when signed in), browser user-agent string, and
                      the request IP address supplied by the network hosting
                      layer.
                    </dd>
                  </div>
                </dl>
              </section>

              <hr className="border-amber-100" />

              {/* Section 3 */}
              <section id="how-we-use" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 03
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  How We Use Customer Information
                </h2>
                <p className="mt-4">
                  We use the information we collect strictly for legitimate
                  e-commerce operations:
                </p>
                <ul className="mt-4 list-disc space-y-2.5 pl-5">
                  <li>
                    <strong>Account Creation &amp; Authentication:</strong> To
                    register your account, authenticate email, OTP, or Google
                    sign-ins, keep your session active across visits, and apply
                    appropriate access controls for retail customers and
                    business partners.
                  </li>
                  <li>
                    <strong>Order Processing &amp; Delivery:</strong> To
                    calculate shipping charges based on destination PIN code,
                    weight, and packaging, prepare fresh Madugula Halwa orders,
                    coordinate dispatch and delivery, and display your order
                    history and saved addresses.
                  </li>
                  <li>
                    <strong>Payment Verification:</strong> To create Razorpay
                    payment orders, verify cryptographic payment signatures on
                    the server, confirm paid amounts, and prevent duplicate
                    order recording.
                  </li>
                  <li>
                    <strong>Customer Support:</strong> To respond to order
                    enquiries, delivery questions, address corrections, or
                    privacy requests received by phone, WhatsApp, or our Contact
                    page.
                  </li>
                  <li>
                    <strong>Fraud Prevention &amp; Website Security:</strong> To
                    detect failed or unauthorized sign-in attempts, validate
                    pricing and shipping server-side, prevent misuse of coupons
                    or partner tools, and maintain reliable storefront
                    operation.
                  </li>
                </ul>
              </section>

              <hr className="border-amber-100" />

              {/* Section 4 */}
              <section id="payment-information" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 04
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Payment Information
                </h2>
                <div className="mt-4 space-y-3">
                  <p>
                    Online payments on{" "}
                    <strong>https://www.swamyfoods.co.in</strong> are processed
                    through <strong>Razorpay</strong> (
                    <span className="font-mono text-xs text-emerald-900">
                      checkout.razorpay.com
                    </span>
                    ). When you initiate checkout, our server creates a Razorpay
                    payment order for the verified order total and opens the
                    Razorpay Checkout interface, prefilling your customer name
                    and mobile number for convenience.
                  </p>
                  <p>
                    <strong>
                      SWAMY FOODS does not collect, access, or store your
                      credit/debit card numbers, card expiry dates, CVV codes,
                      UPI PINs, or net-banking passwords on our servers.
                    </strong>{" "}
                    All sensitive payment credentials are entered directly into
                    Razorpay&apos;s payment interface and handled by Razorpay
                    under its own security practices and privacy policy.
                  </p>
                  <p>
                    Once a payment is completed, SWAMY FOODS verifies the
                    payment signature on our server and stores only
                    non-sensitive transaction references—specifically the{" "}
                    <span className="font-mono text-xs">razorpay_order_id</span>
                    ,{" "}
                    <span className="font-mono text-xs">
                      razorpay_payment_id
                    </span>
                    ,{" "}
                    <span className="font-mono text-xs">
                      razorpay_signature
                    </span>
                    , payment status, and paid amount—to confirm your order and
                    assist with order tracking or payment support.
                  </p>
                </div>
              </section>

              <hr className="border-amber-100" />

              {/* Section 5 */}
              <section id="sharing-of-information" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 05
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Sharing of Information
                </h2>
                <p className="mt-4">
                  We do not sell, rent, or trade your personal information to
                  data brokers or third-party advertising networks. We share
                  information only with essential service providers and parties
                  necessary to operate the website and fulfil your orders:
                </p>
                <ul className="mt-4 list-disc space-y-2.5 pl-5">
                  <li>
                    <strong>Supabase (Authentication &amp; Database):</strong>{" "}
                    Our user authentication, account profiles, saved addresses,
                    product reviews, orders, and security audit logs are hosted
                    and managed using Supabase infrastructure.
                  </li>
                  <li>
                    <strong>Razorpay (Payment Processing):</strong> Order totals
                    and basic prefill contact details (name and mobile number)
                    are shared with Razorpay to generate and process your
                    payment transaction.
                  </li>
                  <li>
                    <strong>Courier and Delivery Partners:</strong> When
                    dispatching your food orders, your recipient name, mobile
                    number, and delivery address (including city, state, and PIN
                    code) are shared with courier or logistics providers solely
                    to deliver your shipment.
                  </li>
                  <li>
                    <strong>Google (Optional OAuth Sign-In):</strong> If you
                    choose to sign in with Google, authentication occurs through
                    Google OAuth in conjunction with Supabase Auth.
                  </li>
                  <li>
                    <strong>Legal and Regulatory Authorities:</strong> We may
                    disclose information if required to do so by applicable
                    Indian law, valid court order, lawful government request, or
                    when reasonably necessary to investigate fraud, enforce
                    website security, or protect the rights and safety of SWAMY
                    FOODS and its customers.
                  </li>
                </ul>
              </section>

              <hr className="border-amber-100" />

              {/* Section 6 */}
              <section id="cookies-and-storage" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 06
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Cookies and Similar Technologies
                </h2>
                <p className="mt-4">
                  Our website uses essential cookies and browser local storage
                  to remember your preferences, keep your shopping cart intact,
                  and maintain your signed-in session. We do not embed
                  third-party advertising trackers or cross-site ad pixels on
                  this storefront.
                </p>

                <div className="mt-5 overflow-x-auto rounded-xl border border-amber-200/80">
                  <table className="w-full min-w-[540px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-amber-200 bg-amber-50/70 text-xs font-bold uppercase tracking-wider text-emerald-950">
                        <th className="px-4 py-3">Storage Type</th>
                        <th className="px-4 py-3">Name / Key</th>
                        <th className="px-4 py-3">Purpose</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100 bg-white">
                      <tr>
                        <td className="px-4 py-3 font-medium text-emerald-950">
                          Cookie
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          swamy_lang
                        </td>
                        <td className="px-4 py-3">
                          Stores your selected language (English, Telugu, or
                          Hindi) with{" "}
                          <span className="font-mono text-xs">SameSite=Lax</span>{" "}
                          so pages render in your preferred language.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-emerald-950">
                          Local Storage
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          Supabase Auth Session
                        </td>
                        <td className="px-4 py-3">
                          Managed by the Supabase client SDK to persist your
                          authenticated session and refresh tokens securely
                          across page visits.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-emerald-950">
                          Local Storage
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          swamy-foods-cart
                        </td>
                        <td className="px-4 py-3">
                          Keeps items in your shopping cart on your device
                          between page loads.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-emerald-950">
                          Local Storage
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          swamyfoods-favorites
                        </td>
                        <td className="px-4 py-3">
                          Remembers products you save to your favourites list in
                          your browser.
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-3 font-medium text-emerald-950">
                          Local Storage
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          Language &amp; Theme Keys
                        </td>
                        <td className="px-4 py-3">
                          Stores your language choice (
                          <span className="font-mono text-xs">
                            swamy-foods-language
                          </span>
                          ) and light/dark appearance preferences.
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <p className="mt-4 text-sm leading-6 text-[#553425]">
                  When Razorpay Checkout loads during payment, or when you sign
                  in via Google OAuth, those third-party providers may also set
                  cookies or browser storage subject to their own privacy
                  policies. You can clear cookies or local storage at any time
                  through your browser settings; however, doing so may sign you
                  out or clear your saved cart and display preferences.
                </p>
              </section>

              <hr className="border-amber-100" />

              {/* Section 7 */}
              <section id="data-security" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 07
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Data Security
                </h2>
                <div className="mt-4 space-y-3">
                  <p>
                    We implement practical technical and operational safeguards
                    to help protect the personal information processed through
                    our website, including:
                  </p>
                  <ul className="list-disc space-y-2 pl-5">
                    <li>
                      Transmitting website traffic over HTTPS encryption on{" "}
                      <strong>https://www.swamyfoods.co.in</strong>.
                    </li>
                    <li>
                      Delegating password storage and authentication token
                      management to Supabase Auth (SWAMY FOODS does not store
                      plain-text passwords in application code or browser local
                      storage).
                    </li>
                    <li>
                      Verifying Razorpay payment signatures and order totals on
                      the server before recording paid orders.
                    </li>
                    <li>
                      Applying role-based access controls and database-level
                      restrictions separating retail customers, business
                      partners, and administrators, along with logging key
                      authentication events.
                    </li>
                  </ul>
                  <p>
                    While we take reasonable care to protect customer data, no
                    method of internet transmission or electronic storage is
                    completely infallible. Accordingly, we cannot guarantee
                    absolute security of information transmitted to or stored by
                    the website. Please keep your login credentials confidential
                    and sign out when using shared devices.
                  </p>
                </div>
              </section>

              <hr className="border-amber-100" />

              {/* Section 8 */}
              <section id="retention-and-deletion" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 08
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Data Retention and Deletion
                </h2>
                <div className="mt-4 space-y-3">
                  <p>
                    We retain your account profile, saved addresses, order
                    records, payment reference IDs, and security logs for as
                    long as reasonably necessary to maintain your account,
                    provide order history, handle customer support or delivery
                    queries, prevent fraud, and satisfy applicable legal,
                    accounting, or dispute-resolution requirements.
                  </p>
                  <p>
                    You can delete your saved delivery addresses directly from
                    your{" "}
                    <Link
                      href="/account"
                      className="font-semibold text-emerald-900 underline decoration-emerald-900/40 underline-offset-2 hover:text-amber-800"
                    >
                      My Account
                    </Link>{" "}
                    page at any time. Automated self-service account deletion is
                    not currently built into the storefront interface. If you
                    would like to request account deactivation or deletion of
                    eligible personal information, please contact us using the
                    details in Section 13. After verifying your identity, we
                    will review and act on your request, noting that historical
                    order and payment reference records may need to be retained
                    where required for legal, tax, accounting, or
                    fraud-prevention purposes.
                  </p>
                </div>
              </section>

              <hr className="border-amber-100" />

              {/* Section 9 */}
              <section id="customer-rights" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 09
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Customer Rights and Requests
                </h2>
                <p className="mt-4">
                  In accordance with applicable Indian data protection and
                  consumer privacy principles, you may exercise the following
                  options regarding your personal information:
                </p>
                <ul className="mt-4 list-disc space-y-2.5 pl-5">
                  <li>
                    <strong>Access Your Information:</strong> Sign in to view
                    your account details, saved delivery addresses (
                    <Link
                      href="/account"
                      className="font-semibold text-emerald-900 underline decoration-emerald-900/40 underline-offset-2 hover:text-amber-800"
                    >
                      /account
                    </Link>
                    ), and past orders (
                    <Link
                      href="/orders"
                      className="font-semibold text-emerald-900 underline decoration-emerald-900/40 underline-offset-2 hover:text-amber-800"
                    >
                      /orders
                    </Link>
                    ).
                  </li>
                  <li>
                    <strong>Request Corrections:</strong> Add or remove saved
                    addresses directly in your account, or contact us to request
                    correction of inaccurate personal details associated with
                    your account or an active order.
                  </li>
                  <li>
                    <strong>Deletion &amp; Consent Choices:</strong> Contact us
                    to request deletion of eligible account data as described in
                    Section 8. Optional features—such as submitting a product
                    review or a voluntary partner location check-in—are strictly
                    opt-in.
                  </li>
                  <li>
                    <strong>Privacy Questions &amp; Grievances:</strong> If you
                    have any concern or grievance about how your personal data
                    is handled, please contact SWAMY FOODS using the verified
                    phone, WhatsApp, or Contact page details listed in Section
                    13. We will verify your identity before fulfilling account
                    or data requests and aim to respond within a reasonable
                    timeframe.
                  </li>
                </ul>
              </section>

              <hr className="border-amber-100" />

              {/* Section 10 */}
              <section id="childrens-privacy" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 10
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Children&apos;s Privacy
                </h2>
                <p className="mt-4">
                  Our website and online ordering services are intended for
                  adults aged 18 years and above who are legally able to make
                  online purchases in India. SWAMY FOODS does not knowingly
                  collect personal information from children under 18 years of
                  age without verifiable parental or legal guardian consent. If
                  you are a parent or guardian and believe your child has
                  submitted personal information through our website, please
                  contact us using the details in Section 13 so we can review
                  and address the matter promptly.
                </p>
              </section>

              <hr className="border-amber-100" />

              {/* Section 11 */}
              <section id="third-party-services" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 11
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Third-Party Services and Links
                </h2>
                <div className="mt-4 space-y-3">
                  <p>
                    Our website integrates with or links to certain third-party
                    services, including <strong>Supabase</strong>{" "}
                    (authentication and database hosting),{" "}
                    <strong>Razorpay</strong> (online payment checkout),{" "}
                    <strong>Google</strong> (optional OAuth sign-in), and
                    external communication or social pages such as{" "}
                    <strong>WhatsApp</strong>, <strong>Instagram</strong>, and{" "}
                    <strong>Facebook</strong>.
                  </p>
                  <p>
                    When you click an external link or interact with a
                    third-party service, your data is governed by that
                    provider&apos;s own privacy policy and terms of service.
                    SWAMY FOODS does not control and is not responsible for the
                    privacy practices or content of third-party websites or
                    platforms. We encourage you to review their privacy policies
                    directly.
                  </p>
                </div>
              </section>

              <hr className="border-amber-100" />

              {/* Section 12 */}
              <section id="policy-changes" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 12
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Changes to This Privacy Policy
                </h2>
                <p className="mt-4">
                  We may update this Privacy Policy periodically to reflect
                  improvements to our website, changes in our payment or
                  delivery providers, or updates to applicable legal
                  requirements. Any revisions will be posted on this page (
                  <span className="font-mono text-xs">/privacy-policy</span>)
                  with an updated &ldquo;Last Updated&rdquo; date at the top. We
                  encourage you to review this page from time to time. Continued
                  use of the website after changes are published indicates your
                  acknowledgement of the revised policy.
                </p>
              </section>

              <hr className="border-amber-100" />

              {/* Section 13 */}
              <section id="contact-information" className="scroll-mt-24">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
                  Section 13
                </p>
                <h2 className="mt-1 font-serif text-2xl font-black text-emerald-950">
                  Contact Information
                </h2>
                <p className="mt-4">
                  If you have any questions about this Privacy Policy, wish to
                  update or inquire about your personal information, or need
                  assistance with a privacy concern, please contact{" "}
                  <strong>SWAMY FOODS</strong> using our official contact
                  channels below:
                </p>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-amber-200/80 bg-[#fffdf8] p-4">
                    <div className="flex items-start gap-3">
                      <MapPin
                        className="mt-0.5 h-5 w-5 shrink-0 text-emerald-900"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                          Business &amp; Dispatch Location
                        </p>
                        <p className="mt-1 font-bold text-emerald-950">
                          SWAMY FOODS
                        </p>
                        <p className="mt-0.5 text-sm leading-6 text-[#4a2b1d]">
                          Madugula, Anakapalli District, Andhra Pradesh — 531027
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-200/80 bg-[#fffdf8] p-4">
                    <div className="flex items-start gap-3">
                      <Globe
                        className="mt-0.5 h-5 w-5 shrink-0 text-emerald-900"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                          Website &amp; Contact Page
                        </p>
                        <p className="mt-1 text-sm">
                          <a
                            href="https://www.swamyfoods.co.in"
                            className="font-semibold text-emerald-950 underline decoration-emerald-900/40 underline-offset-2 hover:text-amber-800"
                          >
                            https://www.swamyfoods.co.in
                          </a>
                        </p>
                        <p className="mt-1.5 text-sm">
                          <Link
                            href="/contact"
                            className="inline-flex items-center gap-1 font-semibold text-emerald-900 hover:text-amber-800"
                          >
                            <span>Visit Contact Page</span>
                            <ArrowUpRight
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          </Link>
                        </p>
                      </div>
                    </div>
                  </div>

                  <a
                    href="tel:+918499899868"
                    className="flex items-start gap-3 rounded-xl border border-amber-200/80 bg-[#fffdf8] p-4 transition-colors hover:border-emerald-800/40 hover:bg-amber-50/50"
                  >
                    <Phone
                      className="mt-0.5 h-5 w-5 shrink-0 text-emerald-900"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                        Phone Support
                      </p>
                      <p className="mt-1 font-bold text-emerald-950">
                        +91 84998 99868
                      </p>
                    </div>
                  </a>

                  <a
                    href={WHATSAPP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-3 rounded-xl border border-amber-200/80 bg-[#fffdf8] p-4 transition-colors hover:border-emerald-800/40 hover:bg-amber-50/50"
                  >
                    <MessageCircle
                      className="mt-0.5 h-5 w-5 shrink-0 text-emerald-900"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                        WhatsApp Support
                      </p>
                      <p className="mt-1 font-bold text-emerald-950">
                        +91 83282 84650
                      </p>
                    </div>
                  </a>
                </div>
              </section>
            </div>
          </article>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
