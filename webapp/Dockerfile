FROM node:22-slim

RUN apt-get update && apt-get install -y \
    chromium \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

# Claude Code CLI dla asystenta w apce (server/assistant/) - wersja przypieta, kazdy laczy wlasne konto.
# Osobna warstwa przed "COPY . .", zeby nie instalowac go przy kazdej zmianie kodu.
RUN npm install -g @anthropic-ai/claude-code@2.1.355 && claude --version

COPY . .

EXPOSE 3000

CMD ["node", "--env-file-if-exists=.env", "server/index.js"]