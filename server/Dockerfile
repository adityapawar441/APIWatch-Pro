FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --workspace=server --include-workspace-root --no-audit
COPY server/src server/src
COPY server/tsconfig.json server/
RUN npm run build:server && npm prune --omit=dev --workspace=server --no-audit

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=5000 REPORT_STORAGE_PATH=/var/data/reports
RUN mkdir -p /var/data/reports && chown -R node:node /var/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY server/release.mjs server/probe.mjs server/
USER node
EXPOSE 5000
HEALTHCHECK --interval=20s --timeout=6s --start-period=45s CMD ["node","server/probe.mjs","api"]
CMD ["node","server/dist/server.js"]
