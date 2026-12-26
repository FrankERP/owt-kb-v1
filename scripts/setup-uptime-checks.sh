#!/usr/bin/env bash
# Creates the two uptime checks that watch production from outside Vercel (ADR-0100, docs/MONITORING.md),
# in the Google Cloud project that already runs the solver and the Scheduler job.
#
#   scripts/setup-uptime-checks.sh you@example.com           # says what it would do
#   scripts/setup-uptime-checks.sh you@example.com --apply   # does it
#
# Safe to run again: anything that already exists with the same name is kept, not duplicated. The
# address is an argument and not in this file because the repository is public. Needs `gcloud`
# signed in on that project (Frank's Mac). Free: ~35,000 runs a month of the 1,000,000 included.
set -euo pipefail

PROJECT="eloquent-figure-421401"
HOST="owt-backstage.vercel.app"
EMAIL="${1:-}"
APPLY="${2:-}"
if [[ ! "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; then
  echo "Usage: $0 <email> [--apply]" >&2
  exit 1
fi

g() { gcloud "$@" --project="$PROJECT" --quiet; }
say() { echo "• $*"; }

if [[ "$APPLY" != "--apply" ]]; then
  say "Dry run (add --apply). In project $PROJECT it would create, if missing:"
  say "an email channel to $EMAIL"
  say "«Backstage responde»: https://$HOST/api/health every 5 minutes"
  say "«Backstage respaldo»: https://$HOST/api/health/backup every 15 minutes"
  say "one alert for each, mailed when at least two places see it fail"
  exit 0
fi

g services enable monitoring.googleapis.com

# Both must answer well first: a check created against a missing page would mail at once.
for path in /api/health /api/health/backup; do
  code=$(curl -s -o /dev/null -m 30 -w '%{http_code}' "https://$HOST$path" || true)
  if [[ "$code" != "200" ]]; then
    echo "https://$HOST$path answered $code, not 200. Nothing created." >&2
    exit 1
  fi
done

CHANNEL=$(g beta monitoring channels list --filter="type=\"email\" AND labels.email_address=\"$EMAIL\"" --format="value(name)" | head -n1)
if [[ -z "$CHANNEL" ]]; then
  CHANNEL=$(g beta monitoring channels create --type=email --display-name="Backstage alertas" --channel-labels="email_address=$EMAIL" --format="value(name)")
  say "channel created"
else
  say "channel already there"
fi

# name, path, minutes between checks, what the mail says
watch() {
  local name="$1" path="$2" period="$3" doc="$4" check id policy
  check=$(g monitoring uptime list-configs --filter="displayName=\"$name\"" --format="value(name)" | head -n1)
  if [[ -z "$check" ]]; then
    check=$(g monitoring uptime create "$name" --resource-type=uptime-url \
      --resource-labels="host=$HOST,project_id=$PROJECT" --protocol=https --path="$path" --validate-ssl=true \
      --status-classes=2xx --matcher-content='"ok":true' --matcher-type=contains-string \
      --regions=usa-iowa,usa-oregon,usa-virginia --period="$period" --timeout=30 --format="value(name)")
    say "$name: check created"
  else
    say "$name: check already there"
  fi
  id="${check##*/}"
  if [[ -n "$(g monitoring policies list --filter="displayName=\"$name\"" --format="value(name)" | head -n1)" ]]; then
    say "$name: alert already there"
    return
  fi
  policy=$(mktemp)
  # Two of the three places must fail (count of false > 1): one place failing is usually its network.
  cat > "$policy" <<JSON
{
  "displayName": "$name",
  "combiner": "OR",
  "documentation": { "mimeType": "text/markdown", "content": "$doc" },
  "conditions": [{
    "displayName": "$name falla",
    "conditionThreshold": {
      "filter": "resource.type = \"uptime_url\" AND metric.type = \"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.labels.check_id = \"$id\"",
      "aggregations": [{
        "alignmentPeriod": "1200s",
        "perSeriesAligner": "ALIGN_NEXT_OLDER",
        "crossSeriesReducer": "REDUCE_COUNT_FALSE",
        "groupByFields": ["resource.label.*"]
      }],
      "comparison": "COMPARISON_GT",
      "thresholdValue": 1,
      "duration": "60s",
      "trigger": { "count": 1 }
    }
  }],
  "notificationChannels": ["$CHANNEL"]
}
JSON
  g monitoring policies create --policy-from-file="$policy" --format="value(name)" > /dev/null
  rm -f "$policy"
  say "$name: alert created"
}

watch "Backstage responde" "/api/health" 5 \
  "Backstage no responde, o no alcanza su base de datos. Revisa primero vercel-status.com y status.sanity.io; si los dos están bien, mira el último despliegue en Vercel. Llega otro correo cuando se recupera."
watch "Backstage respaldo" "/api/health/backup" 15 \
  "No hay un respaldo bueno de las últimas 50 horas. La app sigue funcionando. Qué revisar: docs/BACKUPS.md."
say "Done."
