FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    TZ=America/Mexico_City \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    CHROME_PATH=/usr/bin/chromium \
    DB_PATH=/app/var/citas.db \
    AES_KEY_PATH=/app/var/.db_master.key \
    PM2_HOME=/app/var/pm2

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        chromium \
        fonts-liberation \
        fonts-noto-color-emoji \
        libgbm1 \
        libnss3 \
        libatk1.0-0 \
        libatk-bridge2.0-0 \
        libcups2 \
        libdrm2 \
        libxkbcommon0 \
        libxcomposite1 \
        libxdamage1 \
        libxfixes3 \
        libxrandr2 \
        libasound2 \
        ca-certificates \
        tzdata \
        dumb-init \
    && ln -snf /usr/share/zoneinfo/$TZ /etc/localtime \
    && echo $TZ > /etc/timezone \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install -g pm2

COPY . .
RUN chmod +x docker/entrypoint.sh \
    && mkdir -p data .wwebjs_auth .baileys_auth pm2-apps var

EXPOSE 9222

ENTRYPOINT ["dumb-init", "--"]
CMD ["docker/entrypoint.sh"]
