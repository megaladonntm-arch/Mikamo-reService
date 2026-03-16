from typing import List

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect

from ..models import Location, LocationUpdate
from ..services.geoip import GeoIpError, GeoIpService, get_client_ip

router = APIRouter()
geoip_service = GeoIpService()


@router.get("/api/locations", response_model=List[Location])
async def get_locations(request: Request) -> List[Location]:
    store = request.app.state.store
    return await store.list_locations()


@router.post("/api/locations", response_model=Location)
async def post_location(payload: LocationUpdate, request: Request) -> Location:
    store = request.app.state.store
    location = await store.upsert(payload)
    locations = await store.list_locations()
    await store.broadcast({"type": "locations", "data": [loc.model_dump() for loc in locations]})
    return location


@router.delete("/api/locations/{user_id}")
async def delete_location(user_id: str, request: Request) -> dict:
    store = request.app.state.store
    await store.remove(user_id)
    locations = await store.list_locations()
    await store.broadcast({"type": "locations", "data": [loc.model_dump() for loc in locations]})
    return {"ok": True}


@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws.accept()
    store = ws.app.state.store
    await store.add_connection(ws)
    try:
        locations = await store.list_locations()
        await ws.send_json({"type": "locations", "data": [loc.model_dump() for loc in locations]})
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        await store.remove_connection(ws)


@router.get("/api/geoip/me")
async def geoip_me(request: Request) -> dict:
    ip = get_client_ip(request.client.host if request.client else None)
    try:
        return await geoip_service.lookup(ip)
    except GeoIpError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
