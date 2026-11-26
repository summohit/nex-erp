#!/bin/bash
# 26 Nov 2026: finish the backend deploy after `prisma db push` stopped to avoid
# dropping Employee.biometricCode and _backup_timelog_cap_26nov. The live DB
# already has every new table/column, so the db push step is skipped here.
set -e
SSH_KEY="${NEX_DEPLOY_KEY:-$HOME/.ssh/id_ed25519_nexvps}"
SRV="root@94.136.188.176"; DIR="/var/www/nex-erp"
OPTS="-i $SSH_KEY -o IdentitiesOnly=yes -o BatchMode=yes -o ServerAliveInterval=30"
cd "$(dirname "$0")/.."
echo "→ Syncing backend code"
rsync -az --delete --exclude node_modules --exclude .git --exclude dist --exclude .env --exclude uploads -e "ssh $OPTS" ./ "$SRV:$DIR/backend/"
echo "→ Prisma generate (no db push)"
ssh $OPTS $SRV "cd $DIR/backend && npx prisma generate >/dev/null && echo ok"
echo "→ Building backend"
ssh $OPTS $SRV "cd $DIR/backend && npm run build"
echo "→ Restarting"
ssh $OPTS $SRV "cd $DIR/backend && pm2 restart nex-erp-backend --update-env && pm2 save >/dev/null && echo restarted"
