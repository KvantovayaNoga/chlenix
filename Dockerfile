# ============================================================
# Multi-stage build для фронтенда Chlenix
# Stage 1: Сборка React-приложения
# Stage 2: Nginx для раздачи статики
# ============================================================

# Зеркало npm-реестра и прокси (используются при проблемах с сетью на сервере):
#   docker build --build-arg NPM_REGISTRY=https://registry.npmmirror.com ...
#   docker build --build-arg HTTPS_PROXY=http://proxy:3128 ...
ARG NPM_REGISTRY=https://registry.npmjs.org
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY

# Stage 1: Build
FROM node:22-alpine AS builder
WORKDIR /app

# ВАЖНО: здесь НЕ нужен apk add python3/make/g++ — у фронтенда нет нативных
# зависимостей, а этот слой ломал сборку: в контексте Dockerfile (корень репо)
# нет каталога prisma/ (он есть только в backend/). Контейнеру также не требуются
# python3/make/g++ — их отсутствие не влияет на npm ci для Vite/React.

COPY package*.json .npmrc ./

ARG NPM_REGISTRY
ENV npm_config_registry=${NPM_REGISTRY}

ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY

# Устанавливаем зависимости (ci быстрее и воспроизводимее; fallback на install).
# ВАЖНО (исправление «вечного зависания» сборки): сетевые лимиты npm задаются через
# ENV npm_config_* непосредственно перед слоем (плюс дубли в .npmrc). Без вывода
# прогресса слой «RUN npm ci ---> Running» на медленных сетях выглядит
# зависшим навсегда.
# ВАЖНО: у npm 10 опции `network-timeout` НЕ существует — `npm config set network-timeout`
# завершается с ошибкой «`network-timeout` is not a valid npm option» и роняет слой сборки.
# Аналог из npm@10 называется `fetch-timeout`. Все конфиги задаём через npm_config_* ENV
# ниже по файлу + дублируем в .npmrc (валидные ключи), а здесь только легальные опции.
ENV npm_config_progress=true \
    npm_config_fetch_retries=3 \
    npm_config_fetch_retry_maxtimeout=15000 \
    npm_config_fetch_timeout=60000
RUN (npm ci --no-audit --no-fund --loglevel=info || npm install --no-audit --no-fund --loglevel=info)

# Копируем исходники
COPY . .

# Принимаем VITE_API_URL как build arg.
# По умолчанию — относительный путь /api (nginx проксирует на backend),
# поэтому сборка не зависит от адреса сервера и работает по IP и по домену.
ARG VITE_API_URL=/api
ENV VITE_API_URL=${VITE_API_URL}

# Собираем production-сборку
RUN npm run build

# Stage 2: Nginx для раздачи статики
FROM nginx:1.27-alpine

# Удаляем стандартный конфиг
RUN rm /etc/nginx/conf.d/default.conf

# Копируем наш конфиг nginx
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Копируем собранную статику из builder
COPY --from=builder /app/dist /usr/share/nginx/html

# Healthcheck (nginx-alpine содержит busybox wget)
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q --spider http://127.0.0.1/health || exit 1

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
