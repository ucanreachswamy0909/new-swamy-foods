# Swamy Foods — local installation

## Before you start

- Install Node.js 22 LTS (or the version required by your deployment environment) and VS Code.
- Extract this ZIP to a new folder. Do not extract over the original project.
- Copy your own `.env.local` into the extracted project on your computer. Never upload it or share its contents.

## Install and run

Open the extracted `swamy-foods` folder in VS Code, then use Terminal → New Terminal:

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

Open `http://localhost:3000` after `npm run dev` succeeds.

If `npm ci` reports a registry/DNS error, it is a network/dependency-install issue. Do not delete `package-lock.json`; retry when network access is available.

## Required environment variable names

See `.env.example`. Required names currently referenced in source:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server only; never use in client components)
- `NEXT_PUBLIC_RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET` (server only)
- `NEXT_PUBLIC_SITE_URL`
- `INVOICE_SECRET`

Use Razorpay test credentials for local checkout tests. Do not place real credentials in source files.
