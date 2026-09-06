#!/usr/bin/env bash
# Ajustech / Botsinibananini — Ubuntu 24.04
# Sirve para: Lightsail ~12 USD (2 GB RAM) y la mini PC.
# No es una ISO. Instala Node + PM2 + zona México + swap.
#
# Lightsail:
#   1) AWS → Lightsail → Create instance
#   2) Linux/Unix → Ubuntu 24.04 → plan $12 (2 GB / 2 vCPU / 60 GB)
#   3) Región: Oregon o Ohio. Firewall: SSH 22 (solo tu IP)
#   4) SSH → sube el proyecto a ~/Botsinibananini → bash deploy/setup-ubuntu.sh
#
set -euo pipefail

APP="${AJUSTECH_DIR:-$HOME/Botsinibananini}"
SWAP_MB="${SWAP_MB:-2048}"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "No lo corras como root. Entra como ubuntu (Lightsail) o tu user (mini PC)."
  exit 1
fi

echo "==> Zona horaria México"
sudo timedatectl set-timezone America/Mexico_City

echo "==> Paquetes base"
sudo apt-get update -y
sudo apt-get install -y curl git ca-certificates build-essential python3

if ! command -v node >/dev/null 2>&1; then
  echo "==> Node 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

echo "==> Node $(node -v)  npm $(npm -v)"

if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> PM2"
  sudo npm install -g pm2
fi

if ! swapon --show | grep -q .; then
  echo "==> Swap ${SWAP_MB} MB (el plan de 2 GB se queda corto sin esto)"
  sudo fallocate -l "${SWAP_MB}M" /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count="${SWAP_MB}"
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  if ! grep -q '/swapfile' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
fi

if [[ ! -f "$APP/bot.js" ]]; then
  echo "No está el proyecto en $APP"
  echo "Copia la carpeta desde Windows (sin node_modules) y vuelve a correr este script."
  exit 1
fi

cd "$APP"
echo "==> npm ci"
if [[ -f package-lock.json ]]; then
  npm ci
else
  npm install --omit=dev
fi

mkdir -p data .baileys_auth var

echo "==> PM2"
pm2 delete all >/dev/null 2>&1 || true
pm2 start ecosystem.config.cjs
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" | tail -n 5

echo ""
echo "Listo. Bots en segundo plano."
echo "  pm2 status"
echo "  pm2 logs ajustech-bot1 --raw --lines 40"
echo "  pm2 logs ajustech-bot2 --raw --lines 40"
echo ""
echo "Copia también (si aún no): data/credentials.enc data/*.db .baileys_auth/ .db_master.key"
echo "Sin eso hay que volver a dar altas."
