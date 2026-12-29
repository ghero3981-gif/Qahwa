FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/build ./build
# the server saves accounts and rooms here when there is no database
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "build/server.js"]
