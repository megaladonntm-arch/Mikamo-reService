# Backend (FastAPI)

## Run
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

## API
- `GET /api/locations`
- `POST /api/locations`
- `DELETE /api/locations/{user_id}`
- `WS /ws`
