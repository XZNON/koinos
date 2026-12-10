# web image (12 §1). Builds the workspace and runs the compiled server. `COPY . .` carries config/
# (models.yaml, agents/*.yaml) to /app/config, where KOINOS_MODELS_CONFIG defaults to.
# S14 pins digests and slims the image.
FROM node:22-slim
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
EXPOSE 3000
WORKDIR /app/apps/web
CMD ["node", "dist/main.js"]
