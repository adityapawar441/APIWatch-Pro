FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --no-audit
COPY client client
COPY server/src server/src
ENV VITE_API_BASE_URL=/api/v1
RUN npm run build:client

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
