FROM node:24-alpine

WORKDIR /app

# No runtime dependencies: copy the application and run it.
COPY package.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4321 \
    MEMORA_DB=/data/memora.db

RUN mkdir -p /data && chown -R node:node /data
VOLUME ["/data"]
EXPOSE 4321

USER node
CMD ["node", "src/server.js"]
