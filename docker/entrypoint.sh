#!/bin/sh
set -e
cd /app

mkdir -p /app/data /app/.wwebjs_auth /app/.baileys_auth /app/pm2-apps /app/var

if [ -d /app/citas.db ]; then
  echo "[docker] ERROR: /app/citas.db es un directorio (bind-mount de un archivo que no existía)."
  echo "[docker] Quita esa carpeta y usa el volumen ./var"
  exit 1
fi

if [ -d /app/.db_master.key ]; then
  echo "[docker] ERROR: /app/.db_master.key es un directorio. Usa ./var/.db_master.key"
  exit 1
fi

export TZ="${TZ:-America/Mexico_City}"
export NODE_ENV="${NODE_ENV:-production}"
export CHROME_PATH="${CHROME_PATH:-/usr/bin/chromium}"
export PUPPETEER_EXECUTABLE_PATH="${PUPPETEER_EXECUTABLE_PATH:-$CHROME_PATH}"
export DB_PATH="${DB_PATH:-/app/var/citas.db}"
export AES_KEY_PATH="${AES_KEY_PATH:-/app/var/.db_master.key}"
export PM2_HOME="${PM2_HOME:-/app/var/pm2}"

mkdir -p "$PM2_HOME"

echo "[docker] TZ=$TZ"
echo "[docker] Chrome=$CHROME_PATH"
echo "[docker] DB=$DB_PATH"
echo "[docker] Key=$AES_KEY_PATH"

exec pm2-runtime start ecosystem.config.cjs
