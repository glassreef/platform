FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS builder
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY packages/glassreef-connect ./packages/glassreef-connect
RUN npx tsc --target ES2023 --lib ES2023 --module NodeNext --moduleResolution NodeNext \
    --strict --noUncheckedIndexedAccess --esModuleInterop --skipLibCheck \
    --outDir /build/dist --rootDir /build/packages/glassreef-connect/src \
    packages/glassreef-connect/src/*.ts

FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /app
RUN printf '{"type":"module"}\n' > /app/package.json
COPY --from=builder /build/dist ./dist
RUN mkdir -p /var/lib/glassreef-connect && chown -R node:node /app /var/lib/glassreef-connect
USER node

ENV GLASSREEF_CONNECT_PORT=3100
ENV GLASSREEF_CONNECT_HOST=0.0.0.0
ENV GLASSREEF_CONNECT_DB_PATH=/var/lib/glassreef-connect/connect.db
EXPOSE 3100

CMD ["node", "dist/index.js"]
