# Phase 5: Running the shop

## Every day (5 minutes)
- Admin panel: new orders, anything stuck in `pending` for long.
- **Orders with payment `refund_pending`**: the customer paid and the order was cancelled but the automatic refund could not be sent. Refund it in the Razorpay dashboard, then press **Mark refund done** on that order in Admin > Orders so it stops showing up.
- `pm2 status` and `pm2 logs aksdaily --lines 50` if anything feels off.

## Monitoring
| What | How |
|---|---|
| Site up | UptimeRobot or Better Stack on `https://yourdomain.com/api/health` (alerts to your phone). The endpoint returns 503 if the database is down. |
| Server | `healthcheck.sh` (auto-restart) + `pm2 monit`; watch RAM and disk (`df -h`). |
| Errors | `/var/log/aksdaily/error.log`. Log lines to watch for: `Refund failed`, `Could not reconcile order`, `Webhook error`, `Email SMTP`. |
| Payments | Razorpay dashboard > Webhooks: failed deliveries mean paid orders may not be confirmed. |
| Database | Atlas alerts (connections, storage). |

## Backups
- Atlas continuous backup/snapshots (M10+) are the real protection. **Practice a restore once** into a test cluster.
- `backup-cron.sh` writes nightly JSON exports for 14 days. Copy them off the server (rclone) or a lost VPS takes them with it. Note the JSON export deliberately omits passwords and OTPs, so it cannot restore logins by itself.

## Server care
- Security updates install automatically; reboot monthly (`pm2` restarts the app by itself).
- Deploy with `bash deploy/deploy.sh` (auto-rollback). Tag releases in git.
- Rotate secrets (JWT_SECRET, SMTP app password, Razorpay keys) if a staff member leaves. Changing `JWT_SECRET` logs everyone out.

## Customer feedback
- The contact form emails `CONTACT_EMAIL`; read it daily.
- Ask for Play Store reviews after a delivered order; reply to every review.
- Review weekly: cancelled orders and why, out-of-stock items customers tried to buy, delivery-slot demand, PIN codes people were refused (add `SERVICE_PINCODES` when you expand).
