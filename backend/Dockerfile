FROM node:24-bookworm-slim AS builder

WORKDIR /app/backend

COPY backend/package*.json ./

RUN npm ci

COPY backend/ ./

COPY shared/ /app/shared/

RUN npm run build

RUN npm prune --omit=dev


FROM node:24-bookworm-slim AS production

WORKDIR /app/backend

ENV NODE_ENV=production

COPY --from=builder /app/backend/package*.json ./

COPY --from=builder /app/backend/node_modules ./node_modules

COPY --from=builder /app/backend/dist ./dist

USER node

EXPOSE 3000

CMD ["node", "dist/main.js"]