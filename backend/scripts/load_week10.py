import argparse
import math
import os
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from time import perf_counter

import httpx


def probe(base_url: str, path: str, requests: int, concurrency: int, token: str | None) -> bool:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    with httpx.Client(base_url=base_url, headers=headers, timeout=10) as client:

        def request(_):
            start = perf_counter()
            try:
                result = str(client.get(path).status_code)
            except httpx.HTTPError as error:
                result = type(error).__name__
            return result, perf_counter() - start

        start = perf_counter()
        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            results = list(pool.map(request, range(requests)))
        elapsed = perf_counter() - start

    statuses = Counter(status for status, _ in results)
    durations = sorted(duration for _, duration in results)
    p95_ms = durations[math.ceil(requests * 0.95) - 1] * 1000
    print(f"{path}  {dict(statuses)}  {requests / elapsed:.1f} запр/с  p95={p95_ms:.1f} мс")
    return statuses == {"200": requests}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--requests", type=int, default=200)
    parser.add_argument("--concurrency", type=int, default=10)
    args = parser.parse_args()
    if min(args.requests, args.concurrency) < 1:
        parser.error("число запросов и параллельных клиентов должно быть положительным")
    token = os.environ.get("JOBMATCH_LOAD_TOKEN")
    if not token:
        parser.error("задайте JOBMATCH_LOAD_TOKEN для аккаунта с готовыми оценками")
    paths = ["/vacancies?limit=20", "/matches?limit=20"]
    results = [probe(args.base_url, path, args.requests, args.concurrency, token) for path in paths]
    if not all(results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
