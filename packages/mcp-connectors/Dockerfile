FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS builder
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY packages/mcp-connectors ./packages/mcp-connectors
RUN npx tsc --target ES2023 --lib ES2023 --module NodeNext --moduleResolution NodeNext \
    --strict --noUncheckedIndexedAccess --esModuleInterop --skipLibCheck \
    --outDir /build/dist --rootDir /build/packages/mcp-connectors/src \
    packages/mcp-connectors/src/*.ts

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /app
RUN printf '{"type":"module"}\n' > /app/package.json
COPY --from=builder /build/dist ./dist
RUN chown -R node:node /app
USER node

ENV PORT=3200
ENV HOST=0.0.0.0
ENV GLASSREEF_MCP_CONNECTOR=gmail
EXPOSE 3200

CMD ["node", "dist/index.js"]
