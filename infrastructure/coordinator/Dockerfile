FROM python:3.12-slim
WORKDIR /srv
RUN pip install --no-cache-dir "psycopg[binary]==3.2.9"
COPY coordinator.py ./
USER 65534
CMD ["python", "-Bu", "coordinator.py"]
