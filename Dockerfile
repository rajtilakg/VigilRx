# Stage 1: Build the React + TypeScript web frontend (relative /api paths for same-origin serving)
FROM node:22-slim AS frontend-builder

WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
ENV VITE_API_BASE_URL=""
RUN npm run build

# Stage 2: Build Python FastAPI backend + knowledge.db and serve both API and built frontend
FROM python:3.11-slim

WORKDIR /app

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY A_Z_medicines_dataset_of_India.csv ./A_Z_medicines_dataset_of_India.csv
COPY backend ./backend
COPY --from=frontend-builder /build/frontend/dist ./frontend/dist

WORKDIR /app/backend
RUN python scripts/build_knowledge_db.py

EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
