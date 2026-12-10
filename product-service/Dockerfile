FROM python:3.12-slim
WORKDIR /app

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY scripts ./scripts
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN sed -i 's/\r$//' ./docker-entrypoint.sh \
    && useradd --system --uid 10001 app \
    && chmod 0555 ./docker-entrypoint.sh \
    && chmod 0555 ./scripts/healthcheck.py

USER app
EXPOSE 8000
ENTRYPOINT ["./docker-entrypoint.sh"]
