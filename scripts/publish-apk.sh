#!/bin/bash
# Выложить APK приложения клуба на страницу surf.bau4you.co/android.
#
#   ./scripts/publish-apk.sh ../wbsurf-android/release/Kvantum-1.0.1.apk
#   ./scripts/publish-apk.sh --local <apk>     — в локальную панель (uploads/app)
#
# Версию берёт из самого APK (aapt2), кладёт файл рядом с базой в
# uploads/app и пишет android.json. Старые версии, кроме предыдущей, удаляет.
# Панель перезапускать не нужно: страница читает android.json на каждый запрос.
set -euo pipefail
cd "$(dirname "$0")/.."

LOCAL=0
if [ "${1:-}" = "--local" ]; then LOCAL=1; shift; fi
APK="${1:?Укажите путь к APK}"
[ -f "$APK" ] || { echo "Нет файла $APK"; exit 1; }

AAPT=$(ls -d "$HOME"/Library/Android/sdk/build-tools/*/aapt2 2>/dev/null | tail -1)
[ -n "$AAPT" ] || { echo "Не нашёл aapt2 в Android SDK"; exit 1; }
BADGE=$("$AAPT" dump badging "$APK" 2>/dev/null | sed -n "/^package:/p")
PKG=$(sed -E "s/^package: name='([^']+)'.*/\1/" <<<"$BADGE")
VNAME=$(sed -E "s/.* versionName='([^']+)'.*/\1/" <<<"$BADGE")
VCODE=$(sed -E "s/.* versionCode='([0-9]+)'.*/\1/" <<<"$BADGE")
[[ "$VCODE" =~ ^[0-9]+$ && "$VNAME" =~ ^[0-9A-Za-z._-]+$ ]] || { echo "Не разобрал версию APK"; exit 1; }

# Раздаём только релиз: у отладочной сборки другой id (.debug), и она
# не обновится потом из Google Play
if [ "$PKG" != "ru.wbsurf.club" ]; then
  echo "Это не релизная сборка ($PKG). Нужен APK с id ru.wbsurf.club"; exit 1
fi

FILE="Kvantum-$VNAME.apk"
SHA=$(shasum -a 256 "$APK" | cut -d' ' -f1)
SIZE=$(stat -f%z "$APK")
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
printf '{"file":"%s","versionName":"%s","versionCode":%s,"size":%s,"sha256":"%s","publishedAt":"%s"}\n' \
  "$FILE" "$VNAME" "$VCODE" "$SIZE" "$SHA" "$NOW" > "$TMP/android.json"

# Удалить всё, кроме новой и предыдущей версии
PRUNE='ls -1t Kvantum-*.apk 2>/dev/null | tail -n +3 | xargs -r rm --'

if [ "$LOCAL" = 1 ]; then
  DIR="uploads/app"
  mkdir -p "$DIR"
  cp "$APK" "$DIR/$FILE"
  cp "$TMP/android.json" "$DIR/android.json"
  (cd "$DIR" && ls -1t Kvantum-*.apk | tail -n +3 | xargs rm -f --)
  echo "✅ Локально: $FILE ($VNAME, код $VCODE) → http://localhost:3000/android"
  exit 0
fi

eval "$(grep -E '^(PASS|SERVER)=' deploy.sh)"
SSH=(ssh -o StrictHostKeyChecking=no)
SCP=(scp -q -o StrictHostKeyChecking=no)
if [ -n "${PASS:-}" ] && command -v sshpass >/dev/null; then
  SSH=(sshpass -p "$PASS" "${SSH[@]}"); SCP=(sshpass -p "$PASS" "${SCP[@]}")
fi
REMOTE="/opt/wbsurf/data/uploads/app"

"${SSH[@]}" "$SERVER" "mkdir -p $REMOTE"
"${SCP[@]}" "$APK" "$SERVER:$REMOTE/$FILE.part"
"${SCP[@]}" "$TMP/android.json" "$SERVER:$REMOTE/android.json.part"
# Сначала файл, потом android.json — страница не покажет версию без файла
"${SSH[@]}" "$SERVER" "cd $REMOTE && mv $FILE.part $FILE && mv android.json.part android.json && $PRUNE && ls -la"
echo "✅ Выложено: $FILE ($VNAME, код $VCODE) → https://surf.bau4you.co/android"
