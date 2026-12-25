FROM node:20-alpine AS build
WORKDIR /repo
COPY package.json tsconfig.base.json ./
COPY services/orders ./services/orders
RUN npm install --workspace @shopfront/orders --include-workspace-root
RUN npm run build --workspace @shopfront/orders
RUN npm prune --omit=dev

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/services/orders/dist ./dist
USER node
EXPOSE 4002
CMD ["node", "dist/index.js"]
