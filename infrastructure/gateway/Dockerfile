FROM python:3.12-slim
WORKDIR /srv
RUN pip install --no-cache-dir "psycopg[binary]==3.2.9" "confluent-kafka==2.10.1" "websockets==16.0"
COPY gateway.py check_live.py ./
USER nobody
CMD ["python", "-Bu", "gateway.py"]
