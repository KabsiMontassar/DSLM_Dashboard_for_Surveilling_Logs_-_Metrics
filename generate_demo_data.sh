#!/bin/bash
# Sends real requests to the sample app for a while (180 seconds by default): ./generate_demo_data.sh 60
# About 1 request in 6 fails, enough to set off the HighErrorRate alert.
set -euo pipefail
cd "$(dirname "$0")"
if [ -f .env ]; then set -a; . ./.env; set +a; fi
URL="http://localhost:${SAMPLE_APP_PORT:-3001}"
for _ in $(seq 30); do curl -sf "$URL/api/health" >/dev/null && break; sleep 1; done # It may still be starting
curl -sf "$URL/api/health" >/dev/null || { echo "❌ $URL does not answer. Start it first: docker compose up -d --build"; exit 1; }
END=$((SECONDS + ${1:-180})); N=0
while ((SECONDS < END)); do
  for path in / /api/work / /api/work / /api/error; do
    curl -s -o /dev/null "$URL$path" && N=$((N + 1))
    sleep 0.1
  done
done
echo "✅ $N requests sent. Look at them on http://localhost:${GRAFANA_PORT:-3000}"
