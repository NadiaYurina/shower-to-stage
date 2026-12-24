FROM node:24-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server /src/server
COPY web ./
RUN npm run build -- --outDir /src/public --emptyOutDir

FROM node:24-alpine
WORKDIR /app
COPY server/*.mjs ./
COPY --from=web /src/public ./public
# Песни и база лежат в /data: туда нужно подключить постоянный диск.
# Сервер стартует от root, забирает себе диск и сразу становится обычным пользователем node (1000).
ENV NODE_ENV=production DATA_DIR=/data PUBLIC_DIR=/app/public RUN_AS=1000:1000
EXPOSE 3000
CMD ["node", "server.mjs"]
