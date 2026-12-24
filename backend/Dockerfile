FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY scripts/setup_vision.py scripts/
# The build context only includes allowed files from .dockerignore.
# A fresh checkout has no ONNX weights. setup_vision verifies or fetches them.
COPY backend/ backend/
COPY frontend/src/campusStores.json frontend/src/
RUN python scripts/setup_vision.py
USER 10001
CMD ["uvicorn","backend.main:app","--host","0.0.0.0","--port","8100","--no-access-log"]
