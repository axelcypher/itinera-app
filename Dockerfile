# syntax=docker/dockerfile:1.7
# Base images are pinned by digest for reproducible builds; Dependabot (docker ecosystem) bumps them.

### Build: install everything, build web (Vite) and server (tsup) ###
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

### Production dependencies of the server only ###
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS prod-deps
# better-sqlite3 normally downloads a prebuilt binary; the toolchain is the fallback when none fits.
# Build stage only, base image pinned by digest; pinned Debian package versions would break on every security update.
# hadolint ignore=DL3008
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --workspace @itinera/server \
  # SQLite sources (~10 MB) are only needed to compile; the workspace links point at sources the runtime
  # does not get (the server bundle already contains the shared package).
  && rm -rf node_modules/better-sqlite3/deps node_modules/better-sqlite3/src node_modules/@itinera \
  && find node_modules -mindepth 1 -type d -empty -delete

### Runtime ###
FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS runtime
# YARN_VERSION is inherited from the base image; yarn itself is removed below.
ENV NODE_ENV=production \
    YARN_VERSION= \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data \
    WEB_DIST=/app/web
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/apps/server/dist ./server
COPY --from=build /app/apps/web/dist ./web
# The bundle is ESM; this marks /app as an ES module package. /data belongs to the node user (uid 1000).
# npm, corepack and yarn are not needed to run the app and are the usual source of scanner findings;
# the web source maps stay out of the public web root.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && find web -name '*.map' -delete \
  && printf '{"type":"module","private":true}\n' > package.json \
  && mkdir -p /data \
  && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "server/index.js"]
