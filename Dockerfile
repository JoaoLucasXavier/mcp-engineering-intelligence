# syntax=docker/dockerfile:1
# MCP server over stdio: run with `docker run -i --rm ...` (see README).
# Multi-stage: the runtime image has only dist/ and production dependencies.

FROM node:24-bookworm-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm
WORKDIR /app
COPY package.json pnpm-lock.yaml ./

# Compiles TypeScript with the full dependency set.
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm run build

# Production dependencies only (better-sqlite3 ships prebuilt binaries).
FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    DATABASE_PATH=/app/data/engineering.db
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/dist ./dist
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
# stdout is the MCP channel; logs go to stderr.
ENTRYPOINT ["node", "dist/index.js"]
