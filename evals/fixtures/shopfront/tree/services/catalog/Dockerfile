FROM node:20-alpine AS build
WORKDIR /repo
COPY package.json tsconfig.base.json ./
COPY packages ./packages
COPY services/catalog ./services/catalog
RUN npm install --workspace @shopfront/catalog --include-workspace-root
RUN npm run build --workspace @shopfront/catalog
RUN npm prune --omit=dev

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/services/catalog/dist ./dist
USER node
EXPOSE 4001
CMD ["node", "dist/index.js"]
