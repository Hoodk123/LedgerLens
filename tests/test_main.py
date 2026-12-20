from datetime import date
from decimal import Decimal
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main
from app.db import Base, get_db
from app.extractor import ExtractedInvoice


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    database_path = tmp_path / "test.db"
    test_engine = create_engine(
        f"sqlite:///{database_path}", connect_args={"check_same_thread": False}
    )
    test_session = sessionmaker(bind=test_engine, autoflush=False, autocommit=False)

    def override_get_db():
        with test_session() as db:
            yield db

    monkeypatch.setattr(main, "engine", test_engine)
    main.app.dependency_overrides[get_db] = override_get_db
    with TestClient(main.app) as test_client:
        yield test_client
    main.app.dependency_overrides.clear()
    test_engine.dispose()


def extracted_invoice() -> ExtractedInvoice:
    return ExtractedInvoice.model_validate(
        {
            "vendor": "Acme",
            "invoice_number": "A-100",
            "date": date.today().isoformat(),
            "line_items": [
                {
                    "description": "Widget",
                    "quantity": 2,
                    "unit_price": 5,
                    "total": 10,
                }
            ],
            "subtotal": 10,
            "tax_amount": 1,
            "total": 11,
            "currency": "USD",
        }
    )


def test_invoice_upload_review_list_detail_and_reports(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "extract_invoice", lambda image, mime: extracted_invoice())

    upload_response = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", b"\xff\xd8\xffimage", "image/jpeg")},
    )

    assert upload_response.status_code == 201
    created = upload_response.json()
    assert created["vendor"] == "Acme"
    assert len(created["line_items"]) == 1
    assert {flag["rule"] for flag in created["flags"]} == {"new_vendor"}

    invoice_id = created["id"]
    filtered = client.get(
        "/api/invoices",
        params={
            "status": "pending_review",
            "vendor": "acme",
            "start_date": date.today().isoformat(),
            "end_date": date.today().isoformat(),
        },
    )
    assert [invoice["id"] for invoice in filtered.json()] == [invoice_id]

    detail = client.get(f"/api/invoices/{invoice_id}")
    assert detail.json()["line_items"][0]["description"] == "Widget"

    review = client.post(
        f"/api/invoices/{invoice_id}/review",
        json={"decision": "approve", "note": "Verified"},
    )
    assert review.json()["status"] == "approved"
    assert review.json()["flags"][0]["reviewer_note"] == "Verified"

    summary = client.get("/api/reports/summary").json()
    assert summary["spend_by_vendor"][0]["vendor"] == "Acme"
    assert Decimal(summary["spend_by_vendor"][0]["total"]) == Decimal("11.00")
    assert summary["spend_by_month"][0]["month"] == date.today().strftime("%Y-%m")
    assert summary["flagged_count"] == 0

    dashboard = client.get("/api/reports/kpis").json()
    assert dashboard["kpis"] == {
        "month_spend": "11.00",
        "invoices_processed": 1,
        "flagged_rate": 100.0,
        "pending_reviews": 0,
        "average_invoice_value": "11.00",
    }
    assert len(dashboard["monthly_spend"]) == 6
    assert dashboard["top_vendors"] == [{"vendor": "Acme", "total": "11.00"}]
    assert dashboard["flags_by_rule"] == [{"rule": "new_vendor", "count": 1}]
    assert dashboard["recent_flagged_invoices"][0]["id"] == invoice_id

    export = client.get("/api/reports/export.csv")
    assert export.status_code == 200
    assert "A-100" in export.text


def test_invoice_corrections_replace_fields_and_recalculate_flags(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "extract_invoice", lambda image, mime: extracted_invoice())
    upload = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", b"\xff\xd8\xffimage", "image/jpeg")},
    )
    invoice_id = upload.json()["id"]
    correction = {
        "vendor": "Corrected Acme",
        "invoice_number": "A-200",
        "invoice_date": date.today().isoformat(),
        "subtotal": "10",
        "tax_amount": "0",
        "total": "12",
        "currency": "USD",
        "line_items": [
            {
                "description": "Corrected widget",
                "quantity": "2",
                "unit_price": "5",
                "line_total": "10",
            }
        ],
    }

    updated = client.put(f"/api/invoices/{invoice_id}", json=correction)

    assert updated.status_code == 200
    assert updated.json()["vendor"] == "Corrected Acme"
    assert updated.json()["invoice_number"] == "A-200"
    assert updated.json()["line_items"][0]["description"] == "Corrected widget"
    assert {flag["rule"] for flag in updated.json()["flags"]} == {
        "math_mismatch",
        "new_vendor",
    }

    correction["total"] = "10"
    corrected = client.put(f"/api/invoices/{invoice_id}", json=correction)

    assert corrected.status_code == 200
    assert [flag["rule"] for flag in corrected.json()["flags"]] == ["new_vendor"]

    client.post(
        f"/api/invoices/{invoice_id}/review",
        json={"decision": "approve"},
    )
    rejected_update = client.put(f"/api/invoices/{invoice_id}", json=correction)

    assert rejected_update.status_code == 409


def test_upload_rejects_mismatched_file_signature(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail_if_called(image: bytes, mime_type: str) -> ExtractedInvoice:
        raise AssertionError("Extractor must not receive an invalid upload.")

    monkeypatch.setattr(main, "extract_invoice", fail_if_called)

    response = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", b"not a jpeg", "image/jpeg")},
    )

    assert response.status_code == 415


def test_failed_extraction_is_saved_for_manual_review(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail_extraction(image: bytes, mime_type: str) -> ExtractedInvoice:
        raise main.ExtractionError("Invalid invoice JSON.")

    monkeypatch.setattr(main, "extract_invoice", fail_extraction)

    response = client.post(
        "/api/invoices",
        files={"file": ("invoice.png", b"\x89PNG\r\n\x1a\nimage", "image/png")},
    )

    assert response.status_code == 201
    invoice = response.json()
    assert invoice["status"] == "pending_review"
    assert any(flag["rule"] == "extraction_failed" for flag in invoice["flags"])


def test_upload_rejects_file_over_five_megabytes(client: TestClient) -> None:
    oversized_file = b"\xff\xd8\xff" + b"x" * (5 * 1024 * 1024)

    response = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", oversized_file, "image/jpeg")},
    )

    assert response.status_code == 413


def test_pdf_upload_uses_pdf_mime_type(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    received_mime_types: list[str] = []

    def fake_extract(image: bytes, mime_type: str) -> ExtractedInvoice:
        received_mime_types.append(mime_type)
        return extracted_invoice()

    monkeypatch.setattr(main, "extract_invoice", fake_extract)

    response = client.post(
        "/api/invoices",
        files={"file": ("invoice.pdf", b"%PDF-1.7 data", "application/pdf")},
    )

    assert response.status_code == 201
    assert received_mime_types == ["application/pdf"]


def test_uploaded_invoice_file_can_be_previewed(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(main, "extract_invoice", lambda image, mime: extracted_invoice())
    monkeypatch.setattr(main, "INVOICE_FILES_DIR", tmp_path / "invoice-files")
    image = b"\xff\xd8\xffinvoice image"

    upload = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", image, "image/jpeg")},
    )
    invoice_id = upload.json()["id"]

    preview = client.get(f"/api/invoices/{invoice_id}/file")

    assert preview.status_code == 200
    assert preview.content == image
    assert preview.headers["content-type"] == "image/jpeg"

def test_damaged_pdf_is_rejected_without_saving_or_reporting(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    reported: list[object] = []
    monkeypatch.setattr(main.sentry_sdk, "capture_exception", reported.append)
    monkeypatch.setattr(main.sentry_sdk, "capture_message", reported.append)

    response = client.post(
        "/api/invoices",
        files={"file": ("broken.pdf", b"%PDF-garbage", "application/pdf")},
    )

    assert response.status_code == 422
    assert "could not be opened" in response.json()["detail"]
    assert client.get("/api/invoices").json() == []
    assert reported == []


def test_missing_extraction_config_returns_503_and_reports(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    reported: list[object] = []
    monkeypatch.setattr(main.sentry_sdk, "capture_exception", reported.append)

    def unavailable(image: bytes, mime: str) -> None:
        raise main.ExtractionUnavailableError("FIREWORKS_API_KEY is not set in the environment.")

    monkeypatch.setattr(main, "extract_invoice", unavailable)

    response = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", b"\xff\xd8\xffimage", "image/jpeg")},
    )

    assert response.status_code == 503
    assert client.get("/api/invoices").json() == []
    assert len(reported) == 1


def test_invalid_model_output_is_saved_for_review_and_reported_with_traceback(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    reported: list[BaseException] = []
    monkeypatch.setattr(main.sentry_sdk, "capture_exception", reported.append)

    def invalid(image: bytes, mime: str) -> None:
        raise main.ExtractionError("Fireworks returned invalid invoice JSON after one retry.")

    monkeypatch.setattr(main, "extract_invoice", invalid)

    response = client.post(
        "/api/invoices",
        files={"file": ("invoice.jpg", b"\xff\xd8\xffimage", "image/jpeg")},
    )

    assert response.status_code == 201
    assert "extraction_failed" in {flag["rule"] for flag in response.json()["flags"]}
    assert len(reported) == 1 and isinstance(reported[0], main.ExtractionError)


def test_api_routes_publish_typed_response_schemas(client: TestClient) -> None:
    schema = client.get("/openapi.json").json()
    json_routes = {
        ("post", "/api/invoices"): "InvoiceOut",
        ("get", "/api/invoices/{invoice_id}"): "InvoiceOut",
        ("put", "/api/invoices/{invoice_id}"): "InvoiceOut",
        ("post", "/api/invoices/{invoice_id}/review"): "InvoiceOut",
        ("get", "/api/reports/summary"): "ReportSummary",
        ("get", "/api/reports/kpis"): "DashboardReport",
    }
    for (method, path), model in json_routes.items():
        operation = schema["paths"][path][method]
        success = operation["responses"].get("200") or operation["responses"]["201"]
        ref = success["content"]["application/json"]["schema"]["$ref"]
        assert ref.endswith(f"/{model}"), (method, path, ref)

    list_schema = schema["paths"]["/api/invoices"]["get"]["responses"]["200"]
    assert list_schema["content"]["application/json"]["schema"]["items"]["$ref"].endswith("/InvoiceOut")
    assert all(path.startswith("/api/") for path in schema["paths"])
