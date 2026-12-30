# Stage 1: Build Frontend
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_DESIGNER_PILOT_UI=0
RUN npm run build

# Stage 2: Production Runtime
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY package*.json ./
RUN npm ci --omit=dev && npm install -g tsx
COPY --from=builder /app/dist ./dist
COPY server ./server
COPY db ./db
COPY scripts ./scripts
# Pilot code is present but not mounted unless the explicit runtime option is set.
COPY experiments/designer-generation-router.ts experiments/designer-review-generation-router.ts experiments/designer-draft-router.ts experiments/designer-draft-admin-router.ts experiments/designer-session-router.ts experiments/designer-session-media-router.ts experiments/designer-session-font-router.ts experiments/designer-session-generation.ts experiments/designer-session-service.ts experiments/designer-login-limiter.ts experiments/designer-session-schema-candidate.sql experiments/designer-session-generation-candidate.sql ./experiments/

RUN mkdir -p /app/data/uploads
EXPOSE 3001

# 127.0.0.1, not localhost: where Docker maps localhost to ::1 first, BusyBox wget does not
# fall back to IPv4 and the server (bound to 0.0.0.0) would be reported unhealthy.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3001}/api/health" || exit 1

CMD ["tsx", "server/index.ts"]
