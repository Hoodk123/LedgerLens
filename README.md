# LedgerLens

LedgerLens turns invoice images and PDFs into structured records, checks them for anomalies, and gives finance teams a clear review and reporting workflow.

## What it does

- Extracts vendor, invoice number, date, line items, tax, subtotal, total, and currency with AI.
- Flags duplicates, math errors, unusual amounts, new vendors, date problems, and missing fields.
- Lets reviewers correct extracted data, approve or reject invoices, and add notes.
- Shows monthly spend, vendor spend, invoice status, and anomaly trends.
- Exports report data as CSV.

## How it was built

The project uses one small stack:

- Python and FastAPI for the API
- SQLite and SQLAlchemy for storage
- React, TypeScript, and Vite for the interface (migrating from the original vanilla JavaScript UI)
- A typed API client generated from the backend's OpenAPI schema
- Fireworks AI for image and PDF data extraction
- Pytest for backend tests, Vitest and Testing Library for the frontend

The work follows a simple pipeline: validate the upload, extract fields, save the record, run anomaly rules, and send uncertain results to a review queue. Human review remains the final decision.

## Business value

LedgerLens reduces manual invoice entry and review time, creates a consistent audit trail, and helps catch possible duplicate charges or bookkeeping errors early. It gives small finance teams a faster path from received invoice to approved record.

## AI role

AI reads invoice documents and converts unstructured information into structured JSON. It handles the repetitive extraction work. Rule-based checks then verify totals and compare activity with invoice history. AI and rules work together, while human reviewers confirm uncertain or flagged items.

## Run locally

Python 3.12+ and Node 24+ are required.

**Backend** (API on `http://127.0.0.1:8000`, old UI at `/`):

```bash
uv sync
set FIREWORKS_API_KEY=your_api_key
uv run uvicorn app.main:app --reload
```

**Frontend** (React app, in a second terminal):

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173/app/`. Vite reloads instantly on edits and forwards `/api` calls to the backend.

To serve the React app from FastAPI instead, run `npm run build` in `frontend/` and open `http://127.0.0.1:8000/app`.

SQLite data is stored in `ledgerlens.db`. Uploaded files are stored in `app/invoice_files`.

### Migration status

The UI is moving page by page from vanilla JS (`app/static/`, served at `/`) to React + TypeScript (`frontend/`, served at `/app`). Pages not yet migrated link back to the old UI.

| Page | React |
|---|---|
| Dashboard | Done |
| Invoices + upload | Next |
| Invoice detail | Planned |
| Review queue | Planned |
| Reports | Planned |

### Changing the API

The frontend's typed client is generated from the backend. After changing a route or a model in `app/schemas.py`:

```bash
uv run python scripts/export_openapi.py
cd frontend && npm run gen:api
```

A backend test fails if `frontend/openapi.json` is out of date, and `npm run typecheck` shows every UI spot the change affects.

## Test

```bash
uv run pytest
cd frontend && npm run typecheck && npm test
```

## Deploy on Render

Use the repository's `render.yaml` with Render Blueprints.

When Render asks for environment variables, add `FIREWORKS_API_KEY` in the LedgerLens service under **Environment**. Enter the Fireworks API key as the value. Never add it to Git, `render.yaml`, or source files.

The free-tier deployment uses temporary storage in `/tmp`. Data and uploaded invoices reset when Render redeploys or restarts the service.