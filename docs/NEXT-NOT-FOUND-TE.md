# `next: not found` — ఏమి చేయాలి?

ఈ error సాధారణంగా project dependencies install కానప్పుడు వస్తుంది. `.next.zip` అనేది build/cache files మాత్రమే; అది Next.js package లేదా `node_modules` కు ప్రత్యామ్నాయం కాదు.

ఈ project folder లో `package.json` మరియు `package-lock.json` ఉండాలి. Windows లో Node.js LTS install చేసిన తర్వాత, internet ఉన్నప్పుడు `SETUP-WINDOWS.bat` ను run చేయండి. ఇది మొదట `npm ci` ద్వారా lockfile లోని packages install చేసి, తర్వాత type-check, tests, production build నడుపుతుంది.

`npm ci` network/DNS error తో విఫలమైతే source code మార్చే ముందు internet / firewall / registry access చూడండి. `package-lock.json` ను delete చేయవద్దు; `.next` folder copy చేసి సమస్యను పరిష్కరించడానికి ప్రయత్నించవద్దు.
