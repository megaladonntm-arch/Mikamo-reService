from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
from dotenv import load_dotenv

from app.api.routes import router
from app.services.location_store import LocationStore
from app.db import init_db


def create_app() -> FastAPI:
    load_dotenv()
    app = FastAPI(title="Mikamo Geo")
    app.state.store = LocationStore()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(router)

    @app.on_event("startup")
    async def startup() -> None:
        await init_db()

    return app


app = create_app()
