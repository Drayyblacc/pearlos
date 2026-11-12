#!/bin/sh
# Nightly database backup. Add to crontab on the VPS:
#   0 3 * * * cd /opt/pearlos && sh scripts/backup.sh
# Keeps the last 14 days in ./backups
set -e
mkdir -p backups
docker compose exec -T db pg_dump -U pearl pearl | gzip > "backups/pearl_$(date +%Y%m%d_%H%M).sql.gz"
find backups -name "pearl_*.sql.gz" -mtime +14 -delete
