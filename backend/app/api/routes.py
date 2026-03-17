from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_session
from ..db_models import LocationDB, MediaDB, MessageDB, UserDB
from ..models import Location, LocationUpdate, Message, MessageCreate, new_media_id, new_message_id, now_utc
from ..services.geoip import GeoIpError, GeoIpService, get_client_ip

router = APIRouter()
geoip_service = GeoIpService()


async def _ensure_user(
    session: AsyncSession,
    user_id: str,
    label: Optional[str] = None,
    avatar_url: Optional[str] = None,
) -> UserDB:
    user = await session.get(UserDB, user_id)
    if not user:
        user = UserDB(id=user_id, label=label, avatar_url=avatar_url)
        session.add(user)
    else:
        if label is not None:
            user.label = label
        if avatar_url is not None:
            user.avatar_url = avatar_url
    return user


async def _load_locations(session: AsyncSession) -> List[Location]:
    stmt = select(LocationDB, UserDB).outerjoin(UserDB, UserDB.id == LocationDB.user_id)
    rows = (await session.execute(stmt)).all()
    locations: List[Location] = []
    for loc, user in rows:
        locations.append(
            Location(
                user_id=loc.user_id,
                lat=loc.lat,
                lon=loc.lon,
                avatar_url=user.avatar_url if user else None,
                label=user.label if user else None,
                updated_at=loc.updated_at,
            )
        )
    return locations


async def _message_from_row(msg: MessageDB, sender: Optional[UserDB], media: Optional[MediaDB]) -> Message:
    return Message(
        id=msg.id,
        sender_id=msg.sender_id,
        sender_label=sender.label if sender else None,
        text=msg.text,
        target_id=msg.target_id,
        created_at=msg.created_at,
        media_id=media.id if media else None,
        media_mime=media.mime_type if media else None,
    )


@router.get("/api/locations", response_model=List[Location])
async def get_locations(session: AsyncSession = Depends(get_session)) -> List[Location]:
    return await _load_locations(session)


@router.post("/api/locations", response_model=Location)
async def post_location(
    payload: LocationUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> Location:
    store = request.app.state.store
    await _ensure_user(session, payload.user_id, payload.label, payload.avatar_url)
    location = await session.get(LocationDB, payload.user_id)
    if not location:
        location = LocationDB(
            user_id=payload.user_id,
            lat=payload.lat,
            lon=payload.lon,
            updated_at=now_utc(),
        )
        session.add(location)
    else:
        location.lat = payload.lat
        location.lon = payload.lon
        location.updated_at = now_utc()
    await session.commit()
    locations = await _load_locations(session)
    await store.broadcast({"type": "locations", "data": [loc.model_dump() for loc in locations]})
    user = await session.get(UserDB, payload.user_id)
    return Location(
        user_id=payload.user_id,
        lat=payload.lat,
        lon=payload.lon,
        avatar_url=user.avatar_url if user else payload.avatar_url,
        label=user.label if user else payload.label,
        updated_at=location.updated_at,
    )


@router.delete("/api/locations/{user_id}")
async def delete_location(
    user_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    store = request.app.state.store
    location = await session.get(LocationDB, user_id)
    if location:
        await session.delete(location)
        await session.commit()
    locations = await _load_locations(session)
    await store.broadcast({"type": "locations", "data": [loc.model_dump() for loc in locations]})
    return {"ok": True}


@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws.accept()
    store = ws.app.state.store
    await store.add_connection(ws)
    try:
        async for session in get_session():
            locations = await _load_locations(session)
            await ws.send_json({"type": "locations", "data": [loc.model_dump() for loc in locations]})
            break
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        await store.remove_connection(ws)


@router.get("/api/messages", response_model=List[Message])
async def get_messages(
    request: Request,
    scope: str = "global",
    user_id: Optional[str] = None,
    peer_id: Optional[str] = None,
    limit: int = 80,
    session: AsyncSession = Depends(get_session),
) -> List[Message]:
    if scope == "global":
        stmt = (
            select(MessageDB, UserDB, MediaDB)
            .join(UserDB, UserDB.id == MessageDB.sender_id)
            .outerjoin(MediaDB, MediaDB.id == MessageDB.media_id)
            .where(MessageDB.target_id.is_(None))
            .order_by(MessageDB.created_at.asc())
        )
        rows = (await session.execute(stmt)).all()
        messages = [await _message_from_row(msg, sender, media) for msg, sender, media in rows]
        return messages[-limit:]
    if scope == "direct":
        if not user_id or not peer_id:
            raise HTTPException(status_code=400, detail="user_id and peer_id are required")
        stmt = (
            select(MessageDB, UserDB, MediaDB)
            .join(UserDB, UserDB.id == MessageDB.sender_id)
            .outerjoin(MediaDB, MediaDB.id == MessageDB.media_id)
            .where(
                or_(
                    (MessageDB.sender_id == user_id) & (MessageDB.target_id == peer_id),
                    (MessageDB.sender_id == peer_id) & (MessageDB.target_id == user_id),
                )
            )
            .order_by(MessageDB.created_at.asc())
        )
        rows = (await session.execute(stmt)).all()
        messages = [await _message_from_row(msg, sender, media) for msg, sender, media in rows]
        return messages[-limit:]
    raise HTTPException(status_code=400, detail="unknown scope")


@router.post("/api/messages", response_model=Message)
async def post_message(
    payload: MessageCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> Message:
    location_store = request.app.state.store
    await _ensure_user(session, payload.sender_id, payload.sender_label)
    if payload.target_id:
        await _ensure_user(session, payload.target_id)
    message_id = new_message_id()
    message = MessageDB(
        id=message_id,
        sender_id=payload.sender_id,
        target_id=payload.target_id,
        text=payload.text,
        created_at=now_utc(),
    )
    session.add(message)
    await session.commit()
    sender = await session.get(UserDB, payload.sender_id)
    data = await _message_from_row(message, sender, None)
    await location_store.broadcast({"type": "message", "data": data.model_dump()})
    return data


@router.post("/api/messages/upload", response_model=Message)
async def post_message_upload(
    request: Request,
    session: AsyncSession = Depends(get_session),
    sender_id: str = Form(...),
    sender_label: Optional[str] = Form(None),
    text: Optional[str] = Form(None),
    target_id: Optional[str] = Form(None),
    file: UploadFile = File(...),
) -> Message:
    location_store = request.app.state.store
    if not text and not file:
        raise HTTPException(status_code=400, detail="text or file required")
    await _ensure_user(session, sender_id, sender_label)
    if target_id:
        await _ensure_user(session, target_id)
    blob = await file.read()
    if not blob:
        raise HTTPException(status_code=400, detail="empty file")
    media_id = new_media_id()
    message_id = new_message_id()
    message = MessageDB(
        id=message_id,
        sender_id=sender_id,
        target_id=target_id,
        text=text or file.filename or "Attachment",
        created_at=now_utc(),
        media_id=media_id,
    )
    media = MediaDB(
        id=media_id,
        message_id=message_id,
        mime_type=file.content_type or "application/octet-stream",
        filename=file.filename,
        size_bytes=len(blob),
        blob=blob,
    )
    session.add(message)
    session.add(media)
    await session.commit()
    sender = await session.get(UserDB, sender_id)
    data = await _message_from_row(message, sender, media)
    await location_store.broadcast({"type": "message", "data": data.model_dump()})
    return data


@router.get("/api/media/{media_id}")
async def get_media(media_id: str, session: AsyncSession = Depends(get_session)) -> Response:
    media = await session.get(MediaDB, media_id)
    if not media:
        raise HTTPException(status_code=404, detail="media not found")
    headers = {}
    if media.filename:
        headers["Content-Disposition"] = f'inline; filename="{media.filename}"'
    return Response(media.blob, media_type=media.mime_type, headers=headers)


@router.get("/api/geoip/me")
async def geoip_me(request: Request) -> dict:
    ip = get_client_ip(request.client.host if request.client else None)
    try:
        return await geoip_service.lookup(ip)
    except GeoIpError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
