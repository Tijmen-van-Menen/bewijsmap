FROM node:24-bookworm-slim

# Vaste versie van Claude Code, zodat een nieuwe build niet ineens anders werkt.
ARG CLAUDE_CODE_VERSION=2.1.354
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
 && npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN mkdir -p data && chown node:node data /home/node

ENV NODE_ENV=production HOST=0.0.0.0 PORT=4317 IN_DOCKER=1 DISABLE_AUTOUPDATER=1
USER node
EXPOSE 4317
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:4317/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
