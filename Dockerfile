# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

ARG SITE_URL=
ENV SITE_URL=${SITE_URL}

COPY package.json package-lock.json .npmrc ./
COPY packages ./packages
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build

FROM nginx:1.27-alpine AS runtime

RUN rm -f /etc/nginx/conf.d/default.conf \
    && mkdir -p /var/cache/nginx /var/run \
    && chown -R nginx:nginx /var/cache/nginx /var/run /usr/share/nginx/html /etc/nginx/conf.d

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

# Run nginx master/worker unprivileged on port 8080
RUN sed -i 's/listen\s*80;/listen 8080;/g' /etc/nginx/nginx.conf 2>/dev/null || true \
    && sed -i '/^user\s/d' /etc/nginx/nginx.conf \
    && sed -i -E 's|^pid[[:space:]]+[^;]+;|pid /tmp/nginx.pid;|g' /etc/nginx/nginx.conf

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1

CMD ["nginx", "-g", "daemon off;"]
