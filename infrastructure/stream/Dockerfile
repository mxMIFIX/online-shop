FROM python:3.11-slim-bookworm
ENV SPARK_HOME=/usr/local/lib/python3.11/site-packages/pyspark PYTHONUNBUFFERED=1 SPARK_LOCAL_IP=127.0.0.1
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jre-headless procps ca-certificates && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir pyspark==3.5.5 confluent-kafka==2.10.1
WORKDIR /stream
COPY dependencies.py .
RUN python dependencies.py
COPY stream.py publish.py ./
CMD ["python","-B","stream.py"]
