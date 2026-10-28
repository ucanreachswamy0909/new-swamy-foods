# Privacy and security notes

## Location check-in implemented in this version

The Business Partner dashboard includes an optional one-time location check-in. It only calls the browser Geolocation API after the user checks the consent box and clicks the button. The browser/operating system permission prompt still applies. It records the reported coordinates, accuracy, timestamp, user ID, user-agent, event type, and policy version in the existing `sf_audit_events` table. Admin activity view displays the coordinates and an external map link.

This is not background tracking, continuous GPS monitoring, or a unique device identifier. A user who denies permission can continue using the dashboard. Browser coordinates may be inaccurate, and users can revoke location permission through browser/device settings.

## Retention

No automatic retention job is configured. Before production use, the business must approve a retention period and schedule an audited maintenance job. `database/maintenance/redact-location-after-90-days.sql` is an example of a manual redaction query for review only; do not run it until the organization approves the 90-day policy and confirms the audit schema.

## Existing authentication/audit

The project already has Supabase authentication, role checks through `sf_profiles`, and activity events in `sf_audit_events`. The new category and location endpoints perform server-side authentication and role checks. The existing analytics event endpoint is not a complete immutable identity-provider login audit. Active Supabase session enumeration/revocation, security alerts, and trusted-device management are not implemented here.

## Passkeys / biometrics

WebAuthn/passkey registration and verification are not implemented in this version. Do not claim biometric login is enabled. A correct implementation needs a maintained WebAuthn library, server-side challenge storage/expiry, origin and RP ID validation, credential storage, re-authentication, recovery, and tests. Device biometrics remain on the device; the website must never collect biometric templates.

## Production review still required

- Confirm Supabase RLS against the actual schema and test direct API calls as anon, retail, partner, and admin roles.
- Confirm rate limiting for login/payment and administrative endpoints.
- Confirm payment webhook/verification behavior using the configured Razorpay test environment.
- Approve a privacy notice, retention period, user request process, and applicable Indian legal requirements before collecting business location data in production.
- Do not expose service-role or Razorpay secret keys in browser code or public logs.
