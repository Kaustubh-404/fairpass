# Build from the repository root:  docker build -f relayer/Dockerfile -t fairpass-relayer .
# Run: docker run -p 8787:8787 -v fairpass-data:/data --env-file relayer/.env fairpass-relayer
FROM node:24-slim
RUN corepack enable && corepack prepare pnpm@10.18.2 --activate
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY shared/package.json shared/
COPY relayer/package.json relayer/
RUN pnpm install --filter relayer... --frozen-lockfile
COPY shared/src shared/src
COPY relayer/src relayer/src
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data HOST=0.0.0.0
VOLUME ["/data"]
EXPOSE 8787
USER node
CMD ["node", "relayer/src/server.ts"]
