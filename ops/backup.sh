#!/usr/bin/env bash
# Daily backup (12 section 5). Run from cron on the VM and before every deploy:
#   15 3 * * *  /opt/koinos/ops/backup.sh
# pg_dump -Fc through the postgres container, verified with pg_restore --list, 14 dailies kept, and
# on Sunday a copy to KOINOS_BACKUP_REMOTE (rclone). Prints names and paths only, never a value.
#
# KOINOS_COMPOSE_FILES   space-separated compose files; default: ops/compose.yaml
# KOINOS_BACKUP_DATE     YYYY-MM-DD override of today (UTC); for tests and rehearsals
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$here/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$here/.env"
  set +a
fi

dir="${KOINOS_BACKUP_DIR:-/var/backups/koinos}"
day="${KOINOS_BACKUP_DATE:-$(date -u +%F)}"
keep=14

compose=(docker compose)
for f in ${KOINOS_COMPOSE_FILES:-$here/compose.yaml}; do compose+=(-f "$f"); done

mkdir -p "$dir"
final="$dir/koinos-$day.dump"
partial="$final.partial"
trap 'rm -f "$partial"' EXIT

"${compose[@]}" exec -T postgres pg_dump -U postgres -Fc koinos > "$partial"
if ! "${compose[@]}" exec -T postgres pg_restore --list < "$partial" > /dev/null; then
  echo "backup: the dump of $day failed verification and was discarded" >&2
  exit 1
fi
mv "$partial" "$final"
echo "backup: wrote $final"

# Keep the newest $keep dailies.
mapfile -t dumps < <(find "$dir" -maxdepth 1 -name 'koinos-*.dump' | sort)
if [ "${#dumps[@]}" -gt "$keep" ]; then
  for old in "${dumps[@]:0:${#dumps[@]}-keep}"; do rm -f -- "$old"; done
fi

if [ -z "${KOINOS_BACKUP_REMOTE:-}" ]; then
  echo "backup: warning: KOINOS_BACKUP_REMOTE is not set; the dump stays on this VM only" >&2
elif [ "$(date -u -d "$day" +%u)" = 7 ]; then
  rclone copy "$final" "$KOINOS_BACKUP_REMOTE"
  echo "backup: copied $final off the VM"
fi
