# Build: Node LTS (nodejs.org/dist/index.json -> v26.14.0, "Lithium").
FROM node:26.14.0-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Serve: nginx stable (Docker Hub library/nginx -> 1.30.8).
FROM nginx:1.30.8-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
