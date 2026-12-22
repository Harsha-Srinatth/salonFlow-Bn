FROM node:20-alpine

# tini as PID 1: forwards SIGTERM/SIGINT to node (so the graceful shutdown in server.js runs on
# `docker stop`) and reaps zombie processes.
RUN apk add --no-cache tini

# UV_THREADPOOL_SIZE: password hashing (scrypt, ~32 MiB and 50-100 ms each), DNS lookups, gzip and
#   fs all share libuv's pool (default 4). 8 keeps a login burst from queueing every DNS lookup
#   and file read behind it; peak scrypt memory is 8 x 32 MiB.
# NODE_OPTIONS: cap the V8 heap below the 2 GB host (Caddy, the OS and off-heap buffers need the
#   rest) so the process fails loudly instead of the host swapping or the OOM killer picking.
# SHUTDOWN_TIMEOUT_MS: finish draining before docker's default 10 s stop grace sends SIGKILL.
# All three can be overridden at `docker run` (-e / --env-file take precedence over ENV).
ENV NODE_ENV=production \
    PORT=8080 \
    UV_THREADPOOL_SIZE=8 \
    NODE_OPTIONS=--max-old-space-size=768 \
    SHUTDOWN_TIMEOUT_MS=8000

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Own the files as the unprivileged `node` user the process runs as. `.dockerignore` limits this
# to src/ (no .env, credentials, backups, tests or scripts).
COPY --chown=node:node src ./src

USER node

EXPOSE 8080

# Readiness (not just "process is up"): fails when the database is unreachable or the pool is
# wedged, so an orchestrator restarts or stops routing to a broken instance.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
