"""Write the API's OpenAPI schema to frontend/openapi.json.

The frontend generates its typed API client from this file. A backend test
fails if the committed file is out of date, so run this after changing any
route or response model:

    uv run python scripts/export_openapi.py
    cd frontend && npm run gen:api
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.main import app  # noqa: E402

SCHEMA_PATH = ROOT / "frontend" / "openapi.json"


def render_schema() -> str:
	"""Return the OpenAPI schema as stable, pretty-printed JSON."""
	return json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n"


if __name__ == "__main__":
	SCHEMA_PATH.write_text(render_schema(), encoding="utf-8", newline="\n")
	print(f"Wrote {SCHEMA_PATH.relative_to(ROOT)}")
