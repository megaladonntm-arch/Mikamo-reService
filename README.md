# Mikamo Geo

FastAPI backend + React frontend for live GPS sharing with avatars.

## Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

## Frontend
```powershell
cd frontend
npm install
npm run dev
```
