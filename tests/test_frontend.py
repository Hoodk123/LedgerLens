import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import main
from scripts.export_openapi import SCHEMA_PATH, render_schema


def test_committed_openapi_schema_matches_backend() -> None:
    """The frontend's typed client is generated from frontend/openapi.json.

    If this fails, a route or response model changed. Regenerate with:
        uv run python scripts/export_openapi.py
        cd frontend && npm run gen:api
    """
    committed = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    assert committed == json.loads(render_schema())


@pytest.fixture
def dist(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    build = tmp_path / "dist"
    (build / "assets").mkdir(parents=True)
    (build / "index.html").write_text("<div id=root>react</div>", encoding="utf-8")
    (build / "assets" / "app.js").write_text("console.log('app')", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("outside dist", encoding="utf-8")
    monkeypatch.setattr(main, "FRONTEND_DIST_DIR", build)
    return build


def test_react_app_serves_index_assets_and_client_routes(dist: Path) -> None:
    client = TestClient(main.app)

    assert "react" in client.get("/app").text
    assert "react" in client.get("/app/").text
    assert client.get("/app/assets/app.js").text == "console.log('app')"
    # Unknown paths are React routes: the browser app decides what to show.
    assert "react" in client.get("/app/invoices/42").text


def test_react_app_cannot_read_files_outside_the_build(dist: Path) -> None:
    client = TestClient(main.app)

    response = client.get("/app/..%2Fsecret.txt")

    assert "outside dist" not in response.text


def test_react_app_explains_missing_build(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(main, "FRONTEND_DIST_DIR", tmp_path / "missing")

    response = TestClient(main.app).get("/app")

    assert response.status_code == 404
    assert "npm run build" in response.json()["detail"]
