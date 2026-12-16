# Brisa — Gestão de Imóveis
# Imagem única (com devDependencies) de propósito: mantém prisma CLI e tsx
# disponíveis no container para `db push` no boot e para o seed manual.
FROM node:24-slim

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
COPY scripts ./scripts
COPY public ./public
COPY src ./src
COPY next.config.ts postcss.config.mjs tsconfig.json ./

RUN npx prisma generate
# banco descartável apenas para o build (todas as páginas de dados são dinâmicas)
ENV DATABASE_URL="file:/tmp/build.db"
RUN touch /tmp/build.db && npx prisma db push --skip-generate && npm run build

ENV NODE_ENV=production
# banco real vive no volume /data (ver docker-compose.yml)
ENV DATABASE_URL="file:/data/brisa.db"
EXPOSE 3000

# Atualização versionada verifica backup/paridade antes de sincronizar o schema.
# Nunca adicionar --accept-data-loss: falhas devem impedir o início da aplicação.
CMD ["sh", "-c", "umask 077 && npm run db:migrar-rbac -- --aplicar && npx prisma db push --skip-generate && npm run db:contas-sicoob && exec npm run start"]
