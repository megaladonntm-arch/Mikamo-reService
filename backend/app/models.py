from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, Field


class LocationUpdate(BaseModel):
    user_id: str = Field(..., min_length=1, max_length=64)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    avatar_url: Optional[str] = None
    label: Optional[str] = None


class Location(LocationUpdate):
    updated_at: datetime


def now_utc() -> datetime:
    return datetime.now(timezone.utc)
