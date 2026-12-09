# web image (12 §1). S0 skeleton: builds the workspace and runs the compiled server.
# apps/web arrives in S0b/S0c; S14 pins digests and slims the image. Not built in CI yet.
FROM node:22-slim
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
EXPOSE 3000
WORKDIR /app/apps/web
CMD ["node", "dist/main.js"]
