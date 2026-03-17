from datetime import datetime, timezone
from typing import Optional
from uuid import uuid4

from pydantic import BaseModel, Field


class LocationUpdate(BaseModel):
    user_id: str = Field(..., min_length=1, max_length=64)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    avatar_url: Optional[str] = None
    label: Optional[str] = None


class Location(LocationUpdate):
    updated_at: datetime


class MessageCreate(BaseModel):
    sender_id: str = Field(..., min_length=1, max_length=64)
    sender_label: Optional[str] = None
    text: str = Field(..., min_length=1, max_length=1000)
    target_id: Optional[str] = None


class Message(MessageCreate):
    id: str
    created_at: datetime
    media_id: Optional[str] = None
    media_mime: Optional[str] = None


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def new_message_id() -> str:
    return uuid4().hex


def new_media_id() -> str:
    return uuid4().hex
