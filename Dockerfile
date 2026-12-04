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

# 🔧 Устанавливаем системные зависимости для сборки нативных модулей (если они есть)
# Это часто решает проблему "вечного" npm install в Alpine
RUN apk add --no-cache python3 make g++ libc6-compat

COPY package*.json .npmrc ./
COPY prisma ./prisma/

ARG NPM_REGISTRY
ENV npm_config_registry=${NPM_REGISTRY}

ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY

# 🔧 Добавляем --loglevel=warn, чтобы убрать прогресс-бар, который может вызывать зависания
RUN npm ci --no-audit --no-fund --loglevel=warn || npm install --no-audit --no-fund --loglevel=warn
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
