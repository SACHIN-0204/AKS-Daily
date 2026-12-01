#!/usr/bin/env bash
# Poor man's monitor: restarts the app if /api/health fails twice in a row. Cron every 2 minutes:
#   */2 * * * *  /var/www/aksdaily/deploy/healthcheck.sh
# An external monitor (UptimeRobot / Better Stack on https://yourdomain.com/api/health) is still recommended,
# because this script cannot tell you when the whole server is down.
for attempt in 1 2; do
  curl -fsS -m 8 http://127.0.0.1:5000/api/health | grep -q '"status":"ok"' && exit 0
  sleep 5
done
echo "$(date -Is) health check failed twice, restarting" >> /var/log/aksdaily/healthcheck.log
pm2 restart aksdaily
