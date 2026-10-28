# Secure Login / App Setup (Telugu)

1. Login page lo password pakkana `👁 Show / Hide` option untundi. Retail signup, Business Partner login/signup lo kuda ide option untundi.
2. Password marchipothe `/forgot-password` open chesi email enter cheyyandi. Supabase Dashboard → Authentication → URL Configuration lo site URL mariyu `https://mee-domain/reset-password` redirect URL allow cheyyali.
3. PWA app: website ni HTTPS lo deploy chesina taruvata Android Chrome lo menu → Install app / Add to Home screen; iPhone Safari lo Share → Add to Home Screen. Browser/device batti option marachu.
4. Fingerprint/Face ID biometric login inka complete ga implement cheyyaledu. Daaniki Passkey/WebAuthn server challenge, database lo public-key credential storage, registration/login API, HTTPS domain configuration, device-by-device testing avasaram. Fake biometric button petti login bypass cheyyadam safe kaadu.
5. Google login, SMS OTP, password reset anni Supabase providers/settings tho test cheyyali. Production lo real payments mundu build and end-to-end test mandatory.
