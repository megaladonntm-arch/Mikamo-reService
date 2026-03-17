import asyncio
from typing import List

from fastapi import WebSocket

class LocationStore:
    def __init__(self) -> None:
        self._connections: List[WebSocket] = []
        self._lock = asyncio.Lock()

    async def add_connection(self, ws: WebSocket) -> None:
        async with self._lock:
            self._connections.append(ws)

    async def remove_connection(self, ws: WebSocket) -> None:
        async with self._lock:
            if ws in self._connections:
                self._connections.remove(ws)

    async def broadcast(self, payload: dict) -> None:
        async with self._lock:
            connections = list(self._connections)
        stale: List[WebSocket] = []
        for ws in connections:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            await self.remove_connection(ws)
