import asyncio
from typing import Dict, List

from fastapi import WebSocket

from ..models import Location, LocationUpdate, now_utc


class LocationStore:
    def __init__(self) -> None:
        self._locations: Dict[str, Location] = {}
        self._connections: List[WebSocket] = []
        self._lock = asyncio.Lock()

    async def list_locations(self) -> List[Location]:
        async with self._lock:
            return list(self._locations.values())

    async def upsert(self, update: LocationUpdate) -> Location:
        async with self._lock:
            location = Location(**update.model_dump(), updated_at=now_utc())
            self._locations[update.user_id] = location
            return location

    async def remove(self, user_id: str) -> None:
        async with self._lock:
            if user_id in self._locations:
                del self._locations[user_id]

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
