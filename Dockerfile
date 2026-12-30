ARG NODE_IMAGE=node:24-alpine
ARG BUILD_IMAGE=${NODE_IMAGE}
FROM ${BUILD_IMAGE} AS compile
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=compile /app/node_modules node_modules
COPY --from=compile /app/build/server build/server
COPY --from=compile /app/build/shared build/shared
COPY --from=compile /app/dist dist
COPY migrations migrations
COPY package.json .
RUN mkdir -p /app/media && chown node:node /app/media
USER node
CMD ["node", "build/server/main.js"]
