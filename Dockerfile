FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4173
ENV GLASSREEF_APP=glassreef-web
ENV GLASSREEF_DIST_DIR=/app/dist-glassreef

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist-glassreef ./dist-glassreef
COPY --from=builder /app/dist-server ./dist-server

# Data directory for the optional authenticating edge (signing key + directory). Owned by the
# runtime user so a named volume mounted here is writable.
RUN mkdir -p /var/lib/glassreef-edge && chown node:node /var/lib/glassreef-edge

EXPOSE 4173

USER node
CMD ["node", "dist-server/index.js"]
