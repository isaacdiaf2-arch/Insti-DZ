# Multi-stage production Dockerfile for Insti DZ (TanStack Start + Nitro Node server)
# Must use a Node.js base image (includes node + /bin/sh) — never scratch.

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build && \
    test -f .output/server/index.mjs && \
    grep -q '"preset": "node-server"' .output/nitro.json

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    NITRO_HOST=0.0.0.0 \
    PORT=3000 \
    NITRO_PORT=3000

COPY --from=builder /app/.output ./.output
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/scripts/start.mjs ./scripts/start.mjs

EXPOSE 3000
CMD ["node", "scripts/start.mjs"]
