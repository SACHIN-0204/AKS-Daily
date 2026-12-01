# Phase 3: Android app upgrade

**Your zip contains no Android project**, so there was nothing to modify. Send the Android Studio project (or tell me it does not exist yet) and I'll work on it directly. Below is what the *website* already provides and what remains.

## Choose the approach
| | Trusted Web Activity (TWA) | WebView wrapper |
|---|---|---|
| What it is | Your PWA in full-screen Chrome, packaged for the Store (Bubblewrap / PWABuilder) | Your own Kotlin/Java app embedding a WebView |
| Effort | Low: no app code to maintain | Higher |
| Razorpay / UPI | Works like Chrome, the most reliable | Needs extra handling for UPI app intents |
| Push notifications | Web Push works; FCM needs more setup | Full FCM control |
| Play review risk | Low | Apps that are only a thin website can be rejected ("minimum functionality") unless they add real native value |

**Recommendation:** start with a TWA. Move to a WebView app only if you need native features (barcode scanner, native push, offline screens).

## Already done on the website
- Valid PWA manifest (standalone, maskable icons, shortcuts) and a service worker with an offline page.
- `https://yourdomain.com/.well-known/assetlinks.json` is now served as JSON from `ANDROID_PACKAGE` and `ANDROID_SHA256` (tested). Before this fix the file URL returned the React page, which would have made TWA verification fail and shown a browser address bar.
- Security headers (CSP) already allow the Razorpay checkout script.

## Still to build (when the Android project is available)
1. **Domain verification:** after the first Play upload, copy the *app signing* SHA-256 from Play Console > App integrity into `ANDROID_SHA256`, redeploy, and confirm the URL returns your JSON.
2. **Back button:** back should walk the page history and only then exit; confirm on checkout and the Razorpay window.
3. **Payments inside the app:** test UPI intents (GPay, PhonePe, Paytm) on at least 3 real phones.
4. **Push notifications (new server feature, not built yet):** needs a Firebase project, an endpoint that stores each device token, and server code that sends "order confirmed / out for delivery" pushes next to the existing email and SMS. Order status SMS already exists, so this is an enhancement, not a launch blocker.
5. **Mobile polish:** pull-to-refresh, splash screen, no-internet screen, deep links (`/orders/:id`), keyboard handling on the checkout form.
6. **Account deletion (done on the website side):** Play requires deletion both inside the app and at a public web URL. Both exist now: **My Profile > Delete my account** (`DELETE /api/me`) and the public page `https://yourdomain.com/delete-account`. Customers with an order still in progress are asked to wait or cancel first; order records are kept for accounting with the name, phone and street address removed. In the Play Console data-deletion form, use that page's URL.
