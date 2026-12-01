# Phase 1 report: website preparation

**Root cause:** the backend order/payment layer was older than the frontend, the tests and `CHANGES_PRODUCTION.md`. The docs described a hardened server that the code did not contain.

## Fixed
- `/api/me`, `/api/store`, `/api/contact` were never mounted (the app received HTML instead of JSON).
- Rebuilt: Order model (order number, status history, slot, contact phone, timestamps), order service (atomic cancel, refunds, payment settlement, abandoned-payment expiry), order controller (server pricing, stock reservation, quote, order detail, reorder), payment controller, auth fields.
- **Payment bug:** server returned `key`, the checkout reads `keyId`, so the Razorpay window opened without a key.
- Added Razorpay **webhook** (signature checked), health check, helmet/CSP, graceful shutdown, JSON error handling, per-route rate limits, env validation.
- Passwords and OTP data no longer returned by default; `name` returned alongside `username`.
- **Checkout page rewritten** (it was the old version: no phone, no delivery slot, no server quote): phone-OTP login, saved addresses, PIN check, delivery slots, server-priced totals, retry-without-duplicate for unpaid online orders.
- Server messages aligned with the Hindi translation table (one new Hindi string added).
- Root `build` script now installs backend packages (a Render/VPS deploy would have failed).
- Added admin **Mark refund done** (`PUT /api/orders/:id/refunded`) and customer **Delete my account** (`DELETE /api/me`, plus public `/delete-account` page); Privacy policy brought up to date with phone login and SMS.
- Added `backend/.env.example`, `create-admin` script, `/.well-known/assetlinks.json` (was returning the React page), README seed instructions corrected, unused `bcrypt` removed.

## Verified
| Suite | Result |
|---|---|
| Backend unit | 23/23 |
| Backend HTTP | 10/10 |
| Backend integration (real MongoDB 7) | 33/33 |
| Frontend | 64/64 |
| Production build | compiles, no warnings |
| Manual end-to-end over HTTP | customer + admin flow OK |
| Production boot behind Nginx | gzip, HSTS, SPA routes, smoke 6/6 |

## NOT verified (needs your real accounts)
Live Razorpay payment/refund/webhook delivery, Gmail SMTP, MSG91/Twilio SMS, Cloudinary upload, Certbot/DNS/UFW, any Android behaviour.

## Known remaining items
- `seed.js` wipes all data and uses placeholder product images. Add real products through the admin panel.
- No push notifications yet (needs a Firebase project, Android work).
- `backend/uploads/` holds 28 old leftover files you can delete.
