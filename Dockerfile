# Stage 1: Build frontend React (Vite)
FROM node:20-alpine AS client-build
WORKDIR /client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Runtime backend + hasil build React
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js db.js ./
COPY --from=client-build /client/dist ./client/dist

ENV NODE_ENV=production
ENV PORT=7860
EXPOSE 7860
USER node

CMD ["node", "server.js"]
