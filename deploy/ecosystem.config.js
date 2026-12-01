// PM2 keeps the server running, restarts it if it crashes, and starts it again after a reboot.
module.exports = {
  apps: [{
    name: "aksdaily",
    cwd: "/var/www/aksdaily/backend",
    script: "index.js",
    // One instance: the abandoned-payment sweep runs inside the process. If you ever scale to
    // several instances, move that sweep to a single cron job first.
    instances: 1,
    exec_mode: "fork",
    env: { NODE_ENV: "production", PORT: 5000 },
    max_memory_restart: "400M",
    kill_timeout: 10000,          // matches the 10 s graceful-shutdown limit in index.js
    out_file: "/var/log/aksdaily/out.log",
    error_file: "/var/log/aksdaily/error.log",
    time: true,
  }],
};
