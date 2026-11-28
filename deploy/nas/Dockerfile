# NAS image: uses the front end already built on the PC (frontend/dist), so no Node is needed on the NAS.
FROM python:3.13-alpine
ENV PYTHONUNBUFFERED=1 KERAIR_DB=/data/kerair.db
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ backend/
COPY frontend/dist frontend/dist
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
