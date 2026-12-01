# Phase 2: Private VPS hosting

Everything here was tested in a sandbox: the production server behind a real Nginx (gzip, HSTS, SPA routes, login throttle, smoke test). What could not be tested without your server: Certbot, UFW, PM2 boot start, DNS.

## What you need first
| Item | Notes |
|---|---|
| VPS | Ubuntu 24.04, **2 GB RAM** recommended (1 GB works only because `setup-server.sh` adds swap). A Mumbai / Singapore region is closest to Indore. |
| Domain | Two DNS **A records** (`yourdomain.com` and `www`) pointing at the VPS IP. Wait until `ping yourdomain.com` shows that IP. |
| MongoDB Atlas | Use Atlas, not a database on the VPS. Atlas M10+ has continuous backups. Network Access: allow the VPS IP only. |
| Accounts | Razorpay (live keys after KYC), Cloudinary, Gmail App Password, MSG91 or Twilio. |

## Steps
1. **SSH in as root and run the setup script** (once):
   ```bash
   apt-get install -y git && git clone <your-repo> /tmp/aks && bash /tmp/aks/deploy/setup-server.sh yourdomain.com you@email.com
   ```
   It installs Node 20, Nginx, PM2, Certbot, a firewall (only SSH/80/443 open), fail2ban, automatic security updates, swap, log rotation, and gets the HTTPS certificate (auto-renews).
2. **Get the code as the app user:** `sudo -iu aks`, then `git clone <your-repo> /var/www/aksdaily`.
3. **Configure:** `cp backend/.env.example backend/.env`, fill it in, then `cd backend && npm ci --omit=dev && npm run check-env`. Fix everything it reports. In production the server refuses to start with a bad config (placeholder secret, localhost database, missing keys).
4. **Deploy:** `bash /var/www/aksdaily/deploy/deploy.sh`. It builds the site, restarts through PM2, waits for `/api/health`, runs the smoke test, and **rolls back automatically** if the new version is not healthy.
5. **Create your admin account** (this does not touch other data):
   `ADMIN_PASSWORD='a-long-password' npm --prefix backend run create-admin -- you@email.com "Your Name"`
6. **Load your products** through the admin panel (real photos upload to Cloudinary). Do **not** run `npm run seed` on a live database: it deletes everything.
7. **Razorpay webhook:** Dashboard > Settings > Webhooks > `https://yourdomain.com/api/payments/webhook`, events `payment.captured` and `order.paid`, and put the same secret in `RAZORPAY_WEBHOOK_SECRET`. This is what confirms a payment when a customer closes the tab right after paying.
8. **Schedule jobs** (`crontab -e` as `aks`):
   ```
   30 2 * * *  /var/www/aksdaily/deploy/backup-cron.sh >> /var/log/aksdaily/backup.log 2>&1
   */2 * * * * /var/www/aksdaily/deploy/healthcheck.sh
   ```
9. **Existing data from Render?** Run `npm --prefix backend run migrate:phase2` once against the Atlas database.

## Go-live test (do it in Razorpay *test mode* first)
Phone-OTP login, place a COD order, place an online order with a test card, close the tab mid-payment and confirm the webhook still marks it paid, cancel a paid order (should become `refund_pending` or `refunded`), advance an order to delivered in the admin panel, check the email and SMS arrive. Then switch to live keys and do one real small order.

## Good to know
- **One app instance only.** The abandoned-payment cleanup runs inside the Node process, so don't switch PM2 to cluster mode without moving it to a cron job.
- **Cloudflare:** if you put Cloudflare in front, Nginx would see Cloudflare's IP and per-customer rate limits would break. Add Cloudflare's IP ranges with `set_real_ip_from` plus `real_ip_header CF-Connecting-IP;` and use that in `aks-proxy.conf`.
- **Moving off Render:** keep Render running until the VPS passes the go-live test, then lower the DNS TTL, switch the A records, and keep Render for a few days as a fallback.
- **Updating later:** `git push`, then on the server `bash deploy/deploy.sh`.
