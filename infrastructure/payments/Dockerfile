FROM python:3.12-slim
WORKDIR /srv
RUN pip install --no-cache-dir "psycopg[binary]==3.2.9" "confluent-kafka==2.10.1"
COPY events.py .
CMD ["python", "events.py", "worker"]
