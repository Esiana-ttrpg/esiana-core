FROM node:26-alpine3.24 AS build
WORKDIR /app

# Build the production SQLite driver when a prebuilt binary is unavailable.
RUN apk add --no-cache python3 make g++

# Node 26 images no longer bundle Corepack; keep this in sync with packageManager.
RUN npm install -g pnpm@12.27.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
COPY packages/ssrf-guard/package.json packages/ssrf-guard/
COPY packages/plugin-source-policy/package.json packages/plugin-source-policy/
RUN pnpm install --frozen-lockfile \
  && mkdir -p backend/node_modules
COPY backend ./backend
COPY frontend ./frontend
COPY shared ./shared
COPY packages ./packages
ARG PRISMA_DATABASE_PROVIDER=postgresql
RUN if [ "$PRISMA_DATABASE_PROVIDER" = "sqlite" ]; then \
  sed -i 's/provider = "postgresql"/provider = "sqlite"/' backend/prisma/schema.prisma; \
fi \
  && pnpm --filter backend db:generate
RUN pnpm --filter @esiana/backend --filter frontend --filter @esiana/ssrf-guard --filter @esiana/plugin-source-policy build

RUN pnpm --filter @esiana/backend deploy --prod /prod/backend

RUN set -eux; \
  DEPLOY=/prod/backend; \
  mkdir -p "${DEPLOY}/node_modules/.bin"; \
  cp -a node_modules/prisma "${DEPLOY}/node_modules/"; \
  cp -a node_modules/.bin/prisma "${DEPLOY}/node_modules/.bin/prisma"; \
  # Retain CLI engine artifacts until migrate deploy is proven unused without them.
  if [ -d node_modules/@prisma/engines ]; then \
    mkdir -p "${DEPLOY}/node_modules/@prisma"; \
    cp -a node_modules/@prisma/engines "${DEPLOY}/node_modules/@prisma/"; \
  fi; \
  # prisma.config.ts is required for Prisma ORM v7 CLI (migrate deploy).
  if [ ! -f "${DEPLOY}/prisma.config.ts" ] && [ -f backend/prisma.config.ts ]; then \
    cp -a backend/prisma.config.ts "${DEPLOY}/prisma.config.ts"; \
  fi; \
  cd "${DEPLOY}"; \
  node_modules/.bin/prisma generate; \
  node_modules/.bin/prisma --version; \
  node --input-type=module -e "import('./dist/backend/src/lib/prismaClient.js').then((m) => { if (!m.PrismaClient) process.exit(1); })"; \
  node --input-type=module -e "import('./dist/backend/src/lib/createPrismaClient.js').then((m) => { if (typeof m.createPrismaClient !== 'function') process.exit(1); })"; \
  node --input-type=module -e "import('./dist/backend/src/lib/tagIconSvg.js')"

FROM node:26-alpine3.24 AS runtime
WORKDIR /app

ARG ESIANA_PRODUCT_VERSION
ENV ESIANA_PRODUCT_VERSION=$ESIANA_PRODUCT_VERSION

LABEL org.opencontainers.image.title="Esiana"
LABEL org.opencontainers.image.description="Self-hosted narrative infrastructure for long-form TTRPG campaigns (nginx + API + SPA)"
LABEL org.opencontainers.image.source="https://github.com/Esiana-ttrpg/esiana-core"
LABEL org.opencontainers.image.vendor="Esiana-ttrpg"

RUN apk add --no-cache 'nginx>=1.30.6-r0' su-exec \
  && addgroup -S esiana && adduser -S esiana -G esiana \
  && mkdir -p /data/uploads /app/plugins /run/nginx \
  && chown -R esiana:esiana /data/uploads /app/plugins

ENV NODE_ENV=production

COPY --from=build /app/package.json /app/package.json
COPY --from=build /prod/backend /app/backend
COPY --from=build /app/frontend/dist /usr/share/nginx/html

COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/nginx-esiana.conf /etc/nginx/http.d/default.conf
COPY docker/esiana-entrypoint.sh /entrypoint.sh
COPY docker/apply-schema-migrations.sh /apply-schema-migrations.sh
RUN chmod +x /entrypoint.sh /apply-schema-migrations.sh \
  && test -f /app/backend/prisma/scripts/deploy-sqlite-migrations.mjs \
  && test -f /app/backend/prisma/scripts/sqliteSchema.mjs \
  && nginx -t

EXPOSE 80 3001
ENTRYPOINT ["/bin/sh", "/entrypoint.sh"]
