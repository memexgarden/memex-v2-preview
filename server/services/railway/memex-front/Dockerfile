FROM node:24.18.0-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends jq postgresql-client tini xz-utils zstd \
    && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@12.26.0 --force
WORKDIR /app
RUN chown node:node /app
USER node
ENV CI=true MEMEX_LAUNCHER_CACHE_DIR=/app/programs MEMEX_LAUNCHER_HOME=/app/state \
    MEMEX_LAUNCHER_MODE=local MEMEX_LAUNCHER_ISOLATED_ENV=true \
    MEMEX_WEB_ROOT=/app/dist/server/self-hosted/web MEMEX_WEB_DIST_DIR=/app/dist/server/self-hosted/web
COPY --chown=node:node server/launcher/ server/launcher/
RUN node --input-type=module -e "import {installPrograms} from './server/launcher/installer.mjs'; await installPrograms({cacheDir:process.env.MEMEX_LAUNCHER_CACHE_DIR,targets:['all'],includeOptional:false})"
COPY --chown=node:node . .
RUN pnpm install --frozen-lockfile --ignore-scripts \
    && pnpm --dir server/services/railway/auth install --frozen-lockfile --prod \
    && pnpm --dir server/services/railway/storage-gateway install --frozen-lockfile --prod
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "server/services/railway/memex-front/start.sh"]
