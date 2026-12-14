# ---- 1. Build the React app ---------------------------------------------------
FROM node:22-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci || npm install
COPY frontend/ ./
RUN npx tsc -b && npx vite build --outDir /app/dist

# ---- 2. Django API that also serves the built app ----------------------------
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DJANGO_DEBUG=0 PORT=8000
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=frontend /app/dist ./static_frontend
# Build-time only key (collectstatic needs settings to load); never baked into ENV.
# The real DJANGO_SECRET_KEY is injected at runtime from .env or the host.
RUN DJANGO_SECRET_KEY=build-only-not-secret python manage.py collectstatic --noinput
EXPOSE 8000
# Threads let one worker overlap the outbound API calls of concurrent requests.
CMD gunicorn config.wsgi:application --bind 0.0.0.0:${PORT} --workers 2 --threads 4 --timeout 90
