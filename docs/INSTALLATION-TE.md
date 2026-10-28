# Swamy Foods — Windows Setup (తెలుగు)

## ముందుగా తెలుసుకోవాల్సిన విషయం

`next: not found` అంటే సాధారణంగా ఈ project folder లో Next.js dependency install కాలేదని అర్థం. `.next.zip` అనేది Next.js build/cache output మాత్రమే; అది `node_modules` కాదు, అందువల్ల Next.js package ను install చేయదు. ఈ project ZIP లో `package.json` మరియు `package-lock.json` ఉన్నాయి. వాటి ఆధారంగా dependencies install చేయాలి.

## మొదటిసారి setup

1. ఈ ZIP ను కొత్త folder లో Extract చేయండి. అసలు project మీద Extract చేయవద్దు.
2. Node.js LTS (Node 22 LTS సిఫార్సు) install చేయండి: https://nodejs.org/en/download
3. Extract చేసిన `swamy-foods` folder ను VS Code లో Open చేయండి.
4. మీ స్వంత `.env.local` ను మీ కంప్యూటర్‌లోనే copy చేయండి. దానిని ఎవరికీ పంపవద్దు. `.env.example` లోని placeholder values ను live secrets గా వాడకండి.
5. Internet అందుబాటులో ఉన్నప్పుడు `SETUP-WINDOWS.bat` ను double-click చేయండి. ఇది `npm ci`, type-check, smoke tests, production build ను వరుసగా నడుపుతుంది.
6. అన్ని checks pass అయితే VS Code Terminal లో `npm run dev` నడిపి `http://localhost:3000` తెరవండి.

## npm ci network error ఇస్తే

- Wi-Fi / internet పనిచేస్తోందో చూడండి.
- Company/VPN/firewall `registry.npmjs.org` ను block చేయలేదో చూడండి.
- `package-lock.json` ను delete చేయవద్దు.
- `.next` folder copy చేయడం ద్వారా dependency సమస్య పరిష్కారం కాదు.
- `npm ci` పూర్తి కాకపోతే `next: not found` error రావచ్చు; production build విజయవంతమైందని అనుకోకండి.

## తర్వాత మళ్లీ verify చేయడం

Dependencies ఒకసారి install అయిన తర్వాత `VERIFY-WINDOWS.bat` ను double-click చేయవచ్చు. ఇది type-check, smoke tests, production build ను నడుపుతుంది.

## ముఖ్యమైన జాగ్రత్తలు

- `database/migrations/20261023_dynamic_categories.sql` ను production Supabase లో వెంటనే run చేయవద్దు. ముందుగా actual schema మరియు RLS policies ను review చేసి staging లో పరీక్షించాలి.
- Razorpay keys మరియు Supabase service-role key browser code లో పెట్టవద్దు.
- `.env.local` ను ZIP చేసి share చేయవద్దు.
- Build/test error వస్తే error message మొత్తాన్ని copy/screenshot செய்து வைத்துக் கொள்ளுங்கள்.
