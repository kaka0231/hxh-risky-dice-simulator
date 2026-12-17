import asyncio
import json
import threading
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

router = APIRouter(prefix="/api/events", tags=["events"])


class SSEBroadcaster:
    """Thread-safe asyncio pub/sub broadcaster for Server-Sent Events (SSE)."""

    def __init__(self, max_subscribers: int = 500) -> None:
        self._lock = threading.Lock()
        self._subscribers: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[str]]] = set()
        self._max_subscribers = max_subscribers

    def publish(self, event: str, data: dict[str, Any]) -> None:
        payload = f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
        with self._lock:
            targets = list(self._subscribers)

        for loop, queue in targets:
            if loop.is_closed():
                continue
            try:
                loop.call_soon_threadsafe(self._enqueue_nowait, queue, payload)
            except RuntimeError:
                pass

    @staticmethod
    def _enqueue_nowait(queue: asyncio.Queue[str], payload: str) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass

    async def subscribe(self) -> AsyncGenerator[str, None]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=32)
        entry = (loop, queue)
        with self._lock:
            if len(self._subscribers) < self._max_subscribers:
                self._subscribers.add(entry)
        try:
            yield ": connected\n\n"
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=25.0)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            with self._lock:
                self._subscribers.discard(entry)


broadcaster = SSEBroadcaster()


@router.get("/stream")
async def stream_events() -> StreamingResponse:
    return StreamingResponse(
        broadcaster.subscribe(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
