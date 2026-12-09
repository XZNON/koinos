# worker image (12 §1). Minimal placeholder from S0 without OpenCode; S1 replaces it
# (adds OpenCode 2.0.23, sha256-checked at build). Not built in CI yet.
FROM node:22-slim
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
WORKDIR /app/apps/worker
CMD ["node", "dist/main.js"]
