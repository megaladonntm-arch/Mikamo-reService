import os
from typing import Optional

import httpx


class GeoIpError(Exception):
    pass


class GeoIpService:
    def __init__(self) -> None:
        self._url_template = os.getenv("GEOIP_URL", "https://ipapi.co/{ip}/json/")
        self._timeout = float(os.getenv("GEOIP_TIMEOUT", "5"))

    async def lookup(self, ip: str) -> dict:
        if not ip:
            raise GeoIpError("Missing IP")
        url = self._url_template.format(ip=ip)
        async with httpx.AsyncClient(timeout=self._timeout) as client:
            response = await client.get(url)
            if response.status_code >= 400:
                raise GeoIpError(f"GeoIP provider error: {response.status_code}")
            return response.json()


def get_client_ip(host: Optional[str]) -> str:
    return host or ""
