import json
import math
import multiprocessing as mp
import os
import sys
from collections import Counter
from time import perf_counter

A = 100.0
OMEGA = math.pi / 12


def init(sync, shared, lock):
    global barrier, total, mutex
    barrier, total, mutex = sync, shared, lock


def integrate(task):
    lo, hi, a, step, mode = task
    barrier.wait(30)
    start = perf_counter()
    value = step * math.fsum(
        A * (1 + 0.5 * math.sin(OMEGA * (a + (i + 0.5) * step)))
        for i in range(lo, hi)
    )
    if mode == 'unsafe':
        previous = total.value
        barrier.wait(30)
        total.value = previous + value
    elif mode == 'locked':
        with mutex:
            total.value += value
    return value, os.getpid(), start, perf_counter()


def count_positions(items):
    barrier.wait(30)
    return Counter(items)


def histogram(items, workers):
    ctx = mp.get_context('spawn')
    with ctx.Pool(workers, init, (ctx.Barrier(workers), None, None)) as pool:
        pieces = pool.map(count_positions, [items[i::workers] for i in range(workers)], 1)
    bins = Counter()
    for piece in pieces:
        bins.update(piece)
    baseline = Counter(items)
    return dict(workers=workers, orders=len(items), bins=bins,
                sequential=baseline, matches=bins == baseline)


def compute(a, b, n, workers, method, order, mode='local', start_method='spawn',
            profile=False):
    start = perf_counter()
    ctx = mp.get_context(start_method)
    step = (b - a) / n
    shared = ctx.RawValue('d', 0)
    args = (ctx.Barrier(workers), shared, ctx.Lock())
    tasks = [(n * i // workers, n * (i + 1) // workers, a, step, mode)
             for i in range(workers)]
    with ctx.Pool(workers, init, args) as pool:
        parts = pool.map(integrate, tasks, 1)
        pool.close()
        pool.join()
    if order == 'reverse':
        parts.reverse()
    value = sum(x[0] for x in parts) if mode == 'local' else shared.value
    end = perf_counter()
    reference = A * ((b - a) + 6 / math.pi * (math.cos(OMEGA*a) - math.cos(OMEGA*b)))
    bound = A * 0.5 * OMEGA**2 * (b-a)**3 / (24 * n**2)
    rounding = 1e-12 * max(1, abs(reference))
    error = abs(value - reference)
    result = dict(a=a, b=b, n=n, workers=len(set(x[1] for x in parts)),
                  method=method, order=order, mode=mode, start_method=start_method,
                  value=value, reference=reference, error=error, bound=bound,
                  rounding=rounding, tolerance=bound+rounding,
                  accurate=error <= bound+rounding, elapsed_ms=(end-start)*1000)
    if profile:
        first = min(x[2] for x in parts)
        last = max(x[3] for x in parts)
        result['profile'] = dict(startup_ms=(first-start)*1000,
                                 parallel_ms=(last-first)*1000,
                                 finish_ms=(end-last)*1000)
    return result


if __name__ == '__main__':
    data = json.load(sys.stdin)
    result = histogram(**data) if 'items' in data else compute(**data)
    print(json.dumps(result, allow_nan=False))
