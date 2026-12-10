# worker image (12 §1): the compiled worker plus OpenCode 2.0.23, sha256-checked at build.
# OpenCode 2.0.23 is published as the npm package @opencode/cli-linux-x64 (no GitHub release asset
# exists for it); the tarball is fetched from the registry and rejected unless it matches OPENCODE_SHA256.
# Only linux/amd64 is pinned (orchestrator ruling 16).
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS opencode
ARG OPENCODE_VERSION=2.0.23
ARG OPENCODE_SHA256=f1a73906c031a006b98f2ef00606507f122c55b6eb12a57d38f79498fc65c248
RUN node -e "fetch('https://registry.npmjs.org/@opencode/cli-linux-x64/-/cli-linux-x64-${OPENCODE_VERSION}.tgz').then(r=>{if(!r.ok)process.exit(1);return r.arrayBuffer()}).then(b=>require('fs').writeFileSync('/tmp/oc.tgz',Buffer.from(b)))" \
 && echo "${OPENCODE_SHA256}  /tmp/oc.tgz" | sha256sum -c - \
 && mkdir /oc && tar -xzf /tmp/oc.tgz -C /oc --strip-components=2 package/bin/opencode \
 && chmod 0755 /oc/opencode

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
COPY --from=opencode /oc/opencode /usr/local/bin/opencode
RUN mkdir -p /var/lib/koinos/runs && /usr/local/bin/opencode --version
ENV NODE_ENV=production
WORKDIR /app/apps/worker
CMD ["node", "dist/main.js"]
