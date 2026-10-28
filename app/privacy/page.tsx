import Link from "next/link";
import Header from "@/components/layout/Header";

export const metadata = {
  title: "Privacy Notice | Swamy Foods",
  description: "How Swamy Foods handles account, order, security, and optional location information.",
};

export default function PrivacyPage() {
  return <main className="min-h-screen bg-[#fffaf0] text-[#2c160d]">
    <Header />
    <article className="mx-auto max-w-4xl px-5 py-10 sm:px-8 sm:py-14">
      <p className="text-xs font-bold uppercase tracking-[.2em] text-[#9b5b16]">Swamy Foods</p>
      <h1 className="swamy-serif mt-2 text-3xl font-bold sm:text-4xl">Privacy Notice</h1>
      <p className="mt-3 text-sm text-stone-600">Last updated: 23 October 2026</p>
      <p className="mt-6 leading-7">This notice explains, in general terms, how the Swamy Foods website may process information needed to operate shopping, account, order, customer-support, and business-partner features. The final production policy should be reviewed and approved by the business before launch.</p>
      <section className="mt-8 space-y-6">
        <div><h2 className="text-xl font-bold">Information used to operate the store</h2><p className="mt-2 leading-7">When you use the store, the application may process account details, delivery addresses, cart and order information, payment references, and support messages needed to complete the actions you request. Payment secrets are intended to remain server-side; card or payment credentials should be entered only in the payment provider's supported checkout.</p></div>
        <div><h2 className="text-xl font-bold">Security and activity logs</h2><p className="mt-2 leading-7">The application has activity logging for selected security and product events. Logs may include a user ID, event type, timestamp, route, browser user-agent, and IP address where provided by the hosting environment. Logs should not contain passwords, access tokens, biometric templates, or payment secrets.</p></div>
        <div><h2 className="text-xl font-bold">Optional location check-in for business accounts</h2><p className="mt-2 leading-7">An active seller or retailer may voluntarily use a one-time check-in in the partner dashboard. The browser requests device location permission only after the user accepts the notice and selects the check-in action. If allowed, current coordinates, reported accuracy, account ID, timestamp, and the policy version are recorded for authorized business administrators. This feature does not continuously or secretly track location. Denying location permission does not normally prevent dashboard use.</p></div>
        <div><h2 className="text-xl font-bold">Sharing and access</h2><p className="mt-2 leading-7">Order and account information is available only to the systems and authorized personnel needed to operate the service. Admin and seller access should be restricted by account role and record ownership. Location and security history are sensitive and should be accessed only for legitimate business needs.</p></div>
        <div><h2 className="text-xl font-bold">Retention and your choices</h2><p className="mt-2 leading-7">The business must define and configure retention periods for order, security, and optional location records before production use. This project does not yet enforce automatic location-history deletion. You can deny or revoke browser location permission through your browser or device settings. For account-data questions, correction requests, or privacy concerns, contact Swamy Foods through the contact options on the website.</p></div>
        <div><h2 className="text-xl font-bold">Unfinished controls</h2><p className="mt-2 leading-7">Passkey registration, active-session inventory/revocation, and an automated retention scheduler are not yet implemented. This notice must be reviewed against the actual production configuration and applicable Indian privacy/data-protection requirements before the site is represented as fully compliant.</p></div>
      </section>
      <div className="mt-10 border-t border-[#ead9bb] pt-5"><Link href="/" className="font-bold text-[#754214] underline underline-offset-4">Return to Swamy Foods</Link></div>
    </article>
  </main>;
}
