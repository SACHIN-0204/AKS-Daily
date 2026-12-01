# Phase 4: Play Store

Check the current numbers in Play Console before you start; Google changes testing and API-level rules often.

1. **Developer account** (one-time fee). Personal accounts created recently must run a **closed test with a minimum number of testers for 14 continuous days** (currently 12) before they can apply for production access. Start recruiting testers early; this is usually the longest step. Organisation accounts need a D-U-N-S number but skip that test.
2. **Signed AAB:** generate it in Android Studio (Build > Generate Signed Bundle) or via Bubblewrap. Enable **Play App Signing** and keep the upload keystore and its passwords backed up in two places. If you lose it you cannot update the app.
3. **Target API level:** use the level Play Console currently demands (it rises every August).
4. **Store listing:** name, short and full description, 512x512 icon, 1024x500 feature graphic, at least 2 phone screenshots. Reuse `logo.png` and the banners in `frontend/public`.
5. **Policy forms:** privacy policy URL (you have a Privacy page), Data Safety form (declare name, phone, email, address, order history, and that data is encrypted in transit), content rating, ads declaration (none), target audience (not for children), and the **account deletion URL** (`https://yourdomain.com/delete-account`). The Privacy page was updated to mention phone numbers, SMS codes and saved addresses; make your Data Safety answers match it.
6. **Payments:** groceries are physical goods, so Razorpay is allowed and Google Play Billing is not required.
7. **Test tracks:** internal (instant, up to 100 testers) > closed (the 14-day requirement) > production. Fix crashes from the Android vitals / pre-launch report before promoting.
8. **Submit for review.** Typical review is a few days, but the first submission can take longer. Common rejections: broken login or payment for the reviewer (give them a test account and COD instructions in "App access"), thin WebView-only app, missing account deletion, privacy policy mismatch.
9. Put the live SHA-256 in `ANDROID_SHA256` so the app opens full-screen (TWA).
