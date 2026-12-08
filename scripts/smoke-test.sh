#!/usr/bin/env bash
# Smoke-Test des gebauten Images (CI: Variable IMAGE). Startet den Container wie im Betrieb (1000:4096,
# Bind-Mount, ohne Capabilities) mit dem Mock-Places-Anbieter und prüft Health, SPA, Config und den
# SQLite-Snapshot im Datenordner.
set -euo pipefail
: "${IMAGE:?IMAGE fehlt}"

data="${RUNNER_TEMP:-$(mktemp -d)}/itinera-data"
mkdir -p "$data" && sudo chown 1000:4096 "$data"

docker run -d --name itinera-smoke --user 1000:4096 -v "$data:/data" \
  --cap-drop ALL --security-opt no-new-privileges:true --init \
  -e PLACES_PROVIDER=mock -p 127.0.0.1:8080:8080 "$IMAGE" > /dev/null
trap 'docker logs itinera-smoke; docker rm -f itinera-smoke > /dev/null' EXIT

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/api/health > /dev/null; then break; fi
  sleep 1
done

status=0
health="$(curl -fsS http://127.0.0.1:8080/api/health || true)"
shell="$(curl -fsS http://127.0.0.1:8080/trips/any || true)"
config="$(curl -fsS http://127.0.0.1:8080/api/config || true)"
grep -q '"ok"' <<< "$health" || { echo "::error::Health antwortet nicht"; status=1; }
grep -q '<div id="root">' <<< "$shell" || { echo "::error::SPA fehlt"; status=1; }
grep -q '"placesProvider":"mock"' <<< "$config" || { echo "::error::Config falsch"; status=1; }
docker exec itinera-smoke sh -c 'test -f /data/itinera.db && ls /data/backups/itinera-*.db' > /dev/null \
  || { echo "::error::Datenbank oder Snapshot fehlt"; status=1; }
exit $status
