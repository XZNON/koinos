# web image (12 §1). Builds the workspace and runs the compiled server. `COPY . .` carries config/
# (models.yaml, agents/*.yaml) to /app/config, where KOINOS_MODELS_CONFIG defaults to.
# The base image is pinned by digest; the image is not slimmed (the fake-provider overlay runs tsx from it).
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
EXPOSE 3000
# `docker compose exec web koinos <command>` (12 section 4).
RUN chmod +x /app/apps/web/dist/cli/main.js && ln -s /app/apps/web/dist/cli/main.js /usr/local/bin/koinos
WORKDIR /app/apps/web
CMD ["node", "dist/main.js"]
