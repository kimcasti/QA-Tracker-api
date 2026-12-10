ARG NODE_VERSION=24.22.3
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json* yarn.lock* ./

RUN test "$(yarn --version)" = "1.22.22" && yarn install --frozen-lockfile --production=false

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

FROM node:${NODE_VERSION}-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app ./

EXPOSE 1337

CMD ["npm", "run", "start"]
