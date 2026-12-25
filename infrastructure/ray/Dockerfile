FROM python:3.11-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    RAY_USAGE_STATS_ENABLED=0 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1

RUN pip install --no-cache-dir "ray[default]==2.49.2" \
    && useradd -m -u 10001 star

WORKDIR /home/star

COPY ray_orders.py ./

USER star