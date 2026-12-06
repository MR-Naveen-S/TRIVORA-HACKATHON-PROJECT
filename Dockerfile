# Cloud Run image for the Healy / Sentinel Cloud Console (cloud/app.py)
# Stage 1: build React SPA
FROM node:20-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Python API + static SPA
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SENTINEL_MODE=cloud STATE_DIR=/tmp/state
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
COPY --from=web /web/dist ./cloud/static
EXPOSE 8080
CMD ["sh", "-c", "uvicorn cloud.app:app --host 0.0.0.0 --port ${PORT:-8080}"]
