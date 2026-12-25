FROM node:20-alpine AS build
WORKDIR /repo
COPY package.json tsconfig.base.json ./
COPY packages ./packages
COPY services/inventory ./services/inventory
RUN npm install --workspace @shopfront/inventory --include-workspace-root
RUN npm run build --workspace @shopfront/inventory
RUN npm prune --omit=dev

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/services/inventory/dist ./dist
USER node
EXPOSE 4003
CMD ["node", "dist/index.js"]
