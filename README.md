# Kerair

A personal home dashboard. Phase 1 reads an Atmocube air-quality sensor through
the JSON feed behind its public link, stores one reading per minute in SQLite,
and shows current values and history in a web app that works on phones and
computers.

## Layout

- `backend/app.py` — Python (FastAPI) server: polls Atmo, stores history, serves the API and the built web app.
- `frontend/` — TypeScript web app (Vite, no framework).
- `data/kerair.db` — the history database, created on first run.
- `.env` — your settings (copy `.env.example`). `ATMO_PUBLIC_ID` is the id at the end of your Atmocube public link.

## First-time setup

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r backend\requirements.txt
cd frontend; npm install; npm run build; cd ..
```

## Run

```powershell
.venv\Scripts\python -m uvicorn backend.app:app --port 8000
```

Then open http://localhost:8000. To reach it from a phone on the same Wi-Fi,
add `--host 0.0.0.0` and open `http://<this-pc-ip>:8000`.

History is only collected while the server runs, so it belongs on an always-on
machine (the NAS) once you are happy with it.

## Run on a Synology NAS (Container Manager)

1. In DSM, install **Container Manager** from Package Center (it creates a `docker` shared folder).
2. With File Station, create `docker/kerair` and upload these items into it:
   `backend/`, `frontend/` (without `node_modules` and `dist`), `Dockerfile`,
   `docker-compose.yml`, `.dockerignore` and `.env`.
3. In Container Manager, open **Project > Create**, name it `kerair`, set the
   path to `docker/kerair`, and choose the existing `docker-compose.yml`.
4. Start the project. The first start builds the image, which takes a few minutes.
5. Open `http://<nas-ip>:8000`.

History is stored in `docker/kerair/data/kerair.db` and survives rebuilds. To
update the app, upload the changed files and use **Project > Build** again.

## Front-end development

Run the backend as above, then `npm run dev` in `frontend/` for live reload
(API calls are proxied to port 8000). Run `npm run build` to update what the
backend serves.

## API

- `GET /api/latest` — latest reading and poller status.
- `GET /api/history?metric=co2&hours=24` — averaged series `[ts, avg, min, max]`.
- `GET /api/export.csv?hours=720` — raw readings as CSV.
- `GET /api/meta` — list of metrics.
