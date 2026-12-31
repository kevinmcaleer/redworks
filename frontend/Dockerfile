# syntax=docker/dockerfile:1

# Built on the runner's own architecture: the output is static files, so there is
# no need to emulate a Raspberry Pi to produce them.
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder

WORKDIR /app

# Installed from the lockfile alone so this layer survives source edits.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Vite inlines env vars at build time, so the API URL is a build argument
# rather than a runtime one. Behind the reverse proxy the frontend and API
# share an origin, which is why the default is a bare path — it also means
# session cookies are same-origin and need no CORS exception.
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build


FROM nginx:1.27-alpine AS runtime

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]
