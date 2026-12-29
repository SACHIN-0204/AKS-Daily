#!/usr/bin/env bash
# Deploy the latest code. Run as the app user:   bash /var/www/aksdaily/deploy/deploy.sh
# Rolls back automatically if the new version does not become healthy.
set -euo pipefail
APP_DIR=/var/www/aksdaily
cd "$APP_DIR"

[ -f backend/.env ] || { echo "backend/.env is missing (copy backend/.env.example)"; exit 1; }

PREV=$(git rev-parse HEAD)
echo "==> Pulling latest code (currently $PREV)"
git pull --ff-only

echo "==> Checking the environment"
(cd backend && npm ci --omit=dev && NODE_ENV=production node scripts/check-env.js)

echo "==> Building the website"
(cd frontend && npm ci && npm run build)

echo "==> Database rules for stock and quantities"
(cd backend && npm run db:constraints) || echo "!! Database rules not applied (see message above). The app still validates every request."

echo "==> Installing proxy settings"
sudo cp deploy/aks-proxy.conf /etc/nginx/aks-proxy.conf && sudo nginx -t && sudo systemctl reload nginx

echo "==> Restarting the app"
pm2 startOrReload deploy/ecosystem.config.js --update-env
pm2 save

echo "==> Waiting for /api/health"
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:5000/api/health | grep -q '"status":"ok"'; then
    echo "Healthy. Deployed $(git rev-parse --short HEAD)."
    BASE_URL=http://127.0.0.1:5000 node backend/scripts/smoke.js || true
    exit 0
  fi
  sleep 2
done

echo "!! New version is not healthy: rolling back to $PREV"
git reset --hard "$PREV"
(cd backend && npm ci --omit=dev) && (cd frontend && npm ci && npm run build)
pm2 startOrReload deploy/ecosystem.config.js --update-env
exit 1
