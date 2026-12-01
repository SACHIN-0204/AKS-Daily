#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VPS for AKS Daily.
# Run as root:   bash setup-server.sh yourdomain.com you@example.com
# It is safe to run twice. It does NOT install MongoDB: use MongoDB Atlas (managed, backed up).
set -euo pipefail

DOMAIN="${1:?usage: setup-server.sh yourdomain.com admin@email}"
EMAIL="${2:?usage: setup-server.sh yourdomain.com admin@email}"
APP_USER=aks
APP_DIR=/var/www/aksdaily

echo "==> System update and basic packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y && apt-get upgrade -y
apt-get install -y curl git ufw nginx fail2ban unattended-upgrades certbot python3-certbot-nginx logrotate

echo "==> App user (the app never runs as root)"
id "$APP_USER" &>/dev/null || adduser --disabled-password --gecos "" "$APP_USER"
mkdir -p "$APP_DIR" /var/log/aksdaily /var/backups/aksdaily
chown -R "$APP_USER:$APP_USER" "$APP_DIR" /var/log/aksdaily /var/backups/aksdaily

echo "==> Swap (a 1 GB server runs out of memory while building React without it)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Node.js 20 and PM2"
if ! command -v node &>/dev/null || [[ "$(node -v)" != v20* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
npm install -g pm2
sudo -u "$APP_USER" pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER" | grep "sudo env" | bash || true

echo "==> Firewall: only SSH, HTTP and HTTPS are reachable from outside"
ufw default deny incoming && ufw default allow outgoing
ufw allow OpenSSH && ufw allow 'Nginx Full'
ufw --force enable
systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> Nginx site"
cp "$(dirname "$0")/aks-proxy.conf" /etc/nginx/aks-proxy.conf
sed "s/yourdomain.com/$DOMAIN/g" "$(dirname "$0")/nginx-aksdaily.conf" > /etc/nginx/sites-available/aksdaily
ln -sf /etc/nginx/sites-available/aksdaily /etc/nginx/sites-enabled/aksdaily
rm -f /etc/nginx/sites-enabled/default
# HTTP-only first, so Certbot can prove we own the domain; Certbot then adds HTTPS itself
nginx -t && systemctl reload nginx

echo "==> HTTPS certificate (DNS A records for $DOMAIN and www.$DOMAIN must already point at this server)"
certbot --nginx -d "$DOMAIN" -d "www.$DOMAIN" -m "$EMAIL" --agree-tos --no-eff-email --redirect -n
systemctl enable --now certbot.timer   # automatic renewal

echo "==> Log rotation"
cat > /etc/logrotate.d/aksdaily <<LOG
/var/log/aksdaily/*.log {
  daily
  rotate 14
  compress
  missingok
  notifempty
  copytruncate
}
LOG

cat <<DONE

Server ready. Next, as user '$APP_USER':
  1. git clone <your repo> $APP_DIR
  2. cp $APP_DIR/backend/.env.example $APP_DIR/backend/.env   and fill it in
  3. bash $APP_DIR/deploy/deploy.sh
DONE
