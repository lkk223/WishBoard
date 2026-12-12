FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONPATH=/app \
    DEMO_MODE=true \
    DATABASE_PATH=/data/wishboard.db

WORKDIR /app

RUN groupadd --gid 10001 wishboard \
    && useradd --uid 10001 --gid wishboard --create-home --shell /usr/sbin/nologin wishboard

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

RUN mkdir -p /data && chown -R wishboard:wishboard /app /data

USER wishboard

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=12s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3).read()" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
