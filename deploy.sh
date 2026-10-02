#!/bin/bash
set -e

SERVER="root@89.169.46.204"
PASS="c83RKdW,ZvBx6B"
REMOTE="/opt/wbsurf"

# Бэкап базы перед выкаткой. Лежит в data/ — этот каталог rsync не трогает
echo "🗄  Backing up database..."
ssh -o StrictHostKeyChecking=no "$SERVER" "
  mkdir -p $REMOTE/data/backups
  cp $REMOTE/data/prod.db $REMOTE/data/backups/prod-\$(date +%Y-%m-%d_%H-%M-%S).db
  # Держим последние 10 копий, остальные удаляем
  ls -1t $REMOTE/data/backups/prod-*.db | tail -n +11 | xargs -r rm --
  echo \"   бэкапов: \$(ls -1 $REMOTE/data/backups/prod-*.db | wc -l)\"
"

echo "🔨 Building..."
npm run build

echo "📦 Deploying standalone (without node_modules)..."
# Сборка Next трассирует весь проект — в standalone попадает и каталог
# backups/ с локальными архивами. Один такой на 1,3 ГБ уже забил диск сервера
rsync -az --delete \
  --exclude='data/' \
  --exclude='backups/' \
  --exclude='.git/' \
  --exclude='.claude/' \
  --exclude='.DS_Store' \
  --exclude='deploy.sh' \
  --exclude='start-bot.sh' \
  --exclude='.env*' \
  --exclude='dev.db' \
  --exclude='node_modules/' \
  .next/standalone/ "$SERVER:$REMOTE/"

echo "📦 Syncing node_modules (no delete)..."
rsync -az \
  .next/standalone/node_modules/ "$SERVER:$REMOTE/node_modules/"

echo "🎨 Deploying static assets..."
rsync -az --delete \
  .next/static/ "$SERVER:$REMOTE/.next/static/"

echo "🌐 Deploying public..."
rsync -az \
  public/ "$SERVER:$REMOTE/public/"

echo "🔧 Deploying Prisma client..."
rsync -az \
  node_modules/.prisma/client/ "$SERVER:$REMOTE/node_modules/.prisma/client/"

# Бот запускается из src/ через tsx и не входит в standalone-сборку веба,
# поэтому его пакеты докатываем отдельно. Список — здесь: забытый пакет
# роняет бота в цикл перезапусков (так было с node-ical в CRM)
echo "📡 Deploying bot dependencies..."
for m in telegraf xlsx node-ical rrule-temporal temporal-polyfill temporal-spec temporal-utils node-cron jose; do
  rsync -az "node_modules/$m/" "$SERVER:$REMOTE/node_modules/$m/"
done

echo "🔗 Fixing server.js symlink and start script..."
ssh "$SERVER" "
  mkdir -p $REMOTE/.next/standalone
  ln -sf $REMOTE/server.js $REMOTE/.next/standalone/server.js
  rm -f $REMOTE/dev.db
  printf '#!/bin/bash\ncd $REMOTE\nexec node server.js\n' > $REMOTE/start-web.sh
  chmod +x $REMOTE/start-web.sh
"

echo "🤖 Deploying bot source..."
rsync -az src/bot/ "$SERVER:$REMOTE/src/bot/"
rsync -az src/lib/ "$SERVER:$REMOTE/src/lib/"

echo "🔄 Restarting web and bot..."
ssh "$SERVER" "pm2 restart 1 0"

echo "✅ Done!"
