# syntax=docker/dockerfile:1
# Nightscout Companion: one image, the BFF also serves the built frontend.

# renovate: datasource=node-version depName=node
ARG NODE_VERSION=26.14.0
# renovate: datasource=npm depName=pnpm
ARG PNPM_VERSION=12.16.1

# --- build ------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS build
ARG PNPM_VERSION
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /src

# Install dependencies first for better layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build \
 && pnpm --filter @nsc/server deploy --prod --legacy /out

# --- runtime ----------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS runtime
ARG VERSION=0.1.0
ENV NODE_ENV=production \
    NSC_VERSION=${VERSION} \
    NSC_HOST=0.0.0.0 \
    NSC_PORT=8080 \
    NSC_DATA_DIR=/data \
    NSC_WEB_DIR=/app/web

WORKDIR /app
COPY --from=build /out /app/server
COPY --from=build /src/apps/web/dist /app/web
# The only writable location: the SQLite volume. Runs as the unprivileged "node" user.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.NSC_PORT||8080)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/dist/main.js"]
