import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first_ip = forwarded.split(",")[0].strip()
        if first_ip:
            return first_ip
    return request.client.host if request.client else "unknown"


class SlidingWindowRateLimiter:
    """Thread-safe, memory-bounded in-memory sliding-window rate limiter."""

    def __init__(self, max_requests: int, window_seconds: float, max_keys: int = 5000) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}

    def check(self, key: str, detail: str = "請求過於頻繁，請稍後再試") -> None:
        if self.max_requests <= 0 or self.window_seconds <= 0:
            return
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            if len(self._hits) > self.max_keys:
                self._prune(cutoff)

            bucket = self._hits.get(key)
            if bucket is None:
                bucket = deque()
                self._hits[key] = bucket

            while bucket and bucket[0] < cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=detail)

            bucket.append(now)

    def _prune(self, cutoff: float) -> None:
        stale_keys = [k for k, dq in self._hits.items() if not dq or dq[-1] < cutoff]
        for k in stale_keys:
            del self._hits[k]

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()
