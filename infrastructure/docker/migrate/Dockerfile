FROM node:24-alpine

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable \
    && corepack prepare pnpm@11.20.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/database/package.json ./packages/database/package.json

RUN pnpm install \
    --frozen-lockfile \
    --filter @kurvenfunk/database...

COPY packages/database ./packages/database

WORKDIR /app/packages/database

# Run without root privileges. Call the Prisma CLI directly: pnpm is
# provisioned by corepack in root's cache and would otherwise be
# re-downloaded at runtime for the unprivileged user.
USER node

CMD ["node_modules/.bin/prisma", "migrate", "deploy"]
