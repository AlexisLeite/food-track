#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
install -o root -g root -m 0755 publish.py /usr/local/lib/foodtrack-deploy/
install -o root -g root -m 0644 foodtrack-auth.{service,timer,path} /etc/systemd/system/
systemctl daemon-reload
systemctl start foodtrack-auth.service
systemctl enable --now foodtrack-auth.timer foodtrack-auth.path
if [[ ${1:-} == --activate ]]; then
  grep -q CODEX_ACCESS_FILE /srv/foodtrack-release/master/current/server/codex-server.js
  install -o root -g root -m 0644 30-auth.conf /etc/systemd/system/foodtrack.service.d/
  systemctl daemon-reload
  systemctl start foodtrack-deploy.service
fi
