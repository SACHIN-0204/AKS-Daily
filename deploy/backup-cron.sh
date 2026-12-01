#!/usr/bin/env bash
# Nightly logical backup of the shop database (orders, products, customers) to /var/backups/aksdaily.
# Install (as the app user):  crontab -e   and add:
#   30 2 * * *  /var/www/aksdaily/deploy/backup-cron.sh >> /var/log/aksdaily/backup.log 2>&1
# This is a SAFETY NET. Atlas snapshots (M10+) are the real backup, and copies must also leave this server.
set -euo pipefail
cd /var/www/aksdaily/backend
DEST=/var/backups/aksdaily/$(date +%F)
node scripts/backup.js "$DEST"
find /var/backups/aksdaily -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +   # keep 14 days
# Optional off-site copy, e.g. with rclone to Google Drive / S3:  rclone copy "$DEST" remote:aks-backups/$(date +%F)
