FROM node:22-alpine
RUN mkdir -p /data && chown node:node /data
WORKDIR /app
# .dockerignore lets in only package.json, LICENSE, the entrypoint, src, public and docs/races.
COPY . .
# Build from this folder: from a parent folder, COPY . . would also take that folder's .env and data.
# Stops the build if the context was not this folder, no recorded race got in, or an env file or
# data/ got past .dockerignore.
RUN test -f src/server.js && test -f package.json && ls docs/races/*.json >/dev/null 2>&1 && test -z "$(find . -name '.env*' -o -name '*.env' -o -path ./data)" || { echo 'Stopped: build from the derby folder, with the races in docs/races and no env file or data/ in it.' >&2; exit 1; }
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/data SEED_DIR=/app/docs/races
VOLUME /data
EXPOSE 3000
# For plain Docker (Fly uses the check in fly.toml): /healthz answers 200 while the server serves.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-3000}/healthz" || exit 1
# Starts as root: copies the recorded races into an empty /data/races, hands /data to the node
# user, then runs the command as node.
ENTRYPOINT ["/bin/sh", "/app/docker-entrypoint.sh"]
CMD ["node", "src/server.js"]
