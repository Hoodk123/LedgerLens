import csv
import io
import sentry_sdk
from collections import defaultdict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Query, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAIError
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.anomalies import run_all_rules
from app.config import FRONTEND_DIST_DIR, INVOICE_FILES_DIR, SENTRY_DSN, SENTRY_ENVIRONMENT
from app.db import Base, engine, get_db
from app.extractor import (
	ExtractedInvoice,
	ExtractionError,
	ExtractionUnavailableError,
	UnreadableDocumentError,
	extract_invoice,
)
from app.models import Flag, Invoice, LineItem
from app.reports import build_dashboard_report
from app.schemas import DashboardReport, InvoiceOut, ReportSummary

sentry_sdk.init(
	dsn=SENTRY_DSN,
	environment=SENTRY_ENVIRONMENT,
	traces_sample_rate=0.1,
)

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
INVOICE_NOT_FOUND = "Invoice not found."
ALLOWED_MIME_TYPES = {
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".png": "image/png",
	".pdf": "application/pdf",
}
@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
	Base.metadata.create_all(bind=engine)
	yield


app = FastAPI(title="LedgerLens", lifespan=lifespan)
api = APIRouter(prefix="/api")
app.mount("/static", StaticFiles(directory=Path(__file__).parent / "static"), name="static")


@app.get("/", include_in_schema=False)
def dashboard_page() -> FileResponse:
	"""Serve the finance dashboard."""
	return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/app", include_in_schema=False)
@app.get("/app/{asset_path:path}", include_in_schema=False)
def react_app(asset_path: str = "") -> FileResponse:
	"""Serve the React app build: real files as-is, every other path gets index.html.

	The React app handles its own routes (e.g. /app/invoices/42) in the browser.
	"""
	dist = FRONTEND_DIST_DIR.resolve()
	index = dist / "index.html"
	if not index.is_file():
		raise HTTPException(
			status_code=404,
			detail="The React app has not been built. Run `npm run build` in frontend/.",
		)
	requested = (dist / asset_path).resolve()
	if asset_path and requested.is_relative_to(dist) and requested.is_file():
		return FileResponse(requested)
	return FileResponse(index)


class ReviewRequest(BaseModel):
	decision: Literal["approve", "reject"]
	note: str | None = None


class InvoiceLineItemUpdate(BaseModel):
	description: str
	quantity: Decimal
	unit_price: Decimal
	line_total: Decimal


class InvoiceUpdate(BaseModel):
	vendor: str | None
	invoice_number: str | None
	invoice_date: date | None
	subtotal: Decimal | None
	tax_amount: Decimal | None
	total: Decimal | None
	currency: str | None
	line_items: list[InvoiceLineItemUpdate]


async def read_validated_upload(file: UploadFile) -> tuple[bytes, str]:
	"""Read an upload within the size limit and verify its type and signature."""
	filename = file.filename or ""
	extension = Path(filename).suffix.casefold()
	expected_mime_type = ALLOWED_MIME_TYPES.get(extension)
	if expected_mime_type is None:
		raise HTTPException(status_code=415, detail="Only JPG, PNG, and PDF files are allowed.")
	if file.content_type not in (None, "application/octet-stream", expected_mime_type):
		raise HTTPException(status_code=415, detail="The file extension and content type do not match.")

	contents = await file.read(MAX_UPLOAD_BYTES + 1)
	if len(contents) > MAX_UPLOAD_BYTES:
		raise HTTPException(status_code=413, detail="The uploaded file exceeds the 5 MB limit.")
	if not contents:
		raise HTTPException(status_code=400, detail="The uploaded file is empty.")

	signatures = {
		".jpg": contents.startswith(b"\xff\xd8\xff"),
		".jpeg": contents.startswith(b"\xff\xd8\xff"),
		".png": contents.startswith(b"\x89PNG\r\n\x1a\n"),
		".pdf": contents.startswith(b"%PDF-"),
	}
	if not signatures[extension]:
		raise HTTPException(status_code=415, detail="The uploaded file contents are not a valid supported type.")
	return contents, expected_mime_type


def build_invoice(extracted: ExtractedInvoice) -> Invoice:
	"""Map validated extraction data to the database models."""
	invoice = Invoice(
		vendor=extracted.vendor,
		invoice_number=extracted.invoice_number,
		invoice_date=extracted.date,
		subtotal=extracted.subtotal,
		tax_amount=extracted.tax_amount,
		total=extracted.total,
		currency=extracted.currency,
		status="pending_review",
	)
	invoice.line_items = [
		LineItem(
			description=item.description,
			quantity=item.quantity,
			unit_price=item.unit_price,
			line_total=item.total,
		)
		for item in extracted.line_items
	]
	return invoice


def build_failed_extraction_invoice(error: ExtractionError) -> tuple[Invoice, Flag]:
	"""Create a reviewable invoice and flag when extraction returns invalid data."""
	invoice = Invoice(status="pending_review")
	flag = Flag(
		rule="extraction_failed",
		severity="high",
		reason=f"Invoice extraction failed and requires manual review: {error}",
		resolved=False,
	)
	flag.invoice = invoice
	return invoice, flag


def serialize_invoice(invoice: Invoice) -> InvoiceOut:
	"""Return an invoice and its related records as a typed API response."""
	return InvoiceOut.model_validate(invoice)


def store_invoice_file(contents: bytes, filename: str) -> str:
	"""Store the validated source file under a generated name."""
	extension = Path(filename).suffix.casefold()
	stored_name = f"{uuid4().hex}{extension}"
	try:
		INVOICE_FILES_DIR.mkdir(parents=True, exist_ok=True)
		(INVOICE_FILES_DIR / stored_name).write_bytes(contents)
	except OSError as error:
		raise HTTPException(status_code=500, detail="Could not store the uploaded invoice file.") from error
	return stored_name


def load_invoice(db: Session, invoice_id: int) -> Invoice | None:
	"""Load an invoice with its related records."""
	statement = (
		select(Invoice)
		.where(Invoice.id == invoice_id)
		.options(selectinload(Invoice.line_items), selectinload(Invoice.flags))
	)
	return db.scalar(statement)


def save_invoice(db: Session, invoice: Invoice, history: list[Invoice]) -> Invoice:
	"""Persist an invoice and all anomaly flags in one transaction."""
	try:
		db.add(invoice)
		db.flush()
		db.add_all(run_all_rules(invoice, history))
		db.commit()
	except SQLAlchemyError as error:
		db.rollback()
		raise HTTPException(status_code=500, detail="Could not save the invoice.") from error
	saved_invoice = load_invoice(db, invoice.id)
	if saved_invoice is None:
		raise RuntimeError("The saved invoice could not be reloaded.")
	return saved_invoice


@api.post(
	"/invoices",
	status_code=status.HTTP_201_CREATED,
	responses={
		400: {"description": "The uploaded file is empty."},
		413: {"description": "The uploaded file exceeds the 5 MB limit."},
		415: {"description": "The file type is unsupported or its contents do not match."},
		422: {"description": "The document is damaged or unreadable."},
		500: {"description": "The invoice could not be saved."},
		502: {"description": "The invoice extraction service is unavailable."},
		503: {"description": "Invoice extraction is not configured."},
	},
)
async def upload_invoice(
	file: Annotated[UploadFile, File()],
	db: Annotated[Session, Depends(get_db)],
) -> InvoiceOut:
	"""Validate, extract, review, and store an uploaded invoice."""
	try:
		contents, mime_type = await read_validated_upload(file)
	finally:
		await file.close()

	history = list(db.scalars(select(Invoice)).all())
	try:
		extracted = await run_in_threadpool(extract_invoice, contents, mime_type)
	except UnreadableDocumentError as error:
		# The customer's file is damaged: tell them, don't store it, and keep it out of Sentry.
		raise HTTPException(
			status_code=422,
			detail=f"{error} Please re-scan or re-export the document and upload it again.",
		) from error
	except ExtractionUnavailableError as error:
		sentry_sdk.capture_exception(error)
		raise HTTPException(
			status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
			detail="Invoice extraction is temporarily unavailable. Please try again later.",
		) from error
	except ExtractionError as error:
		# The AI returned unusable data: keep the invoice for manual review and report it.
		with sentry_sdk.new_scope() as scope:
			scope.set_level("warning")
			sentry_sdk.capture_exception(error)
		invoice, failure_flag = build_failed_extraction_invoice(error)
		failure_flag.invoice = invoice
	except OpenAIError as error:
		sentry_sdk.capture_exception(error)
		raise HTTPException(
			status_code=502,
			detail="The invoice extraction service is unavailable.",
		) from error
	else:
		invoice = build_invoice(extracted)

	invoice.file_path = store_invoice_file(contents, file.filename or "invoice")
	try:
		return serialize_invoice(save_invoice(db, invoice, history))
	except HTTPException:
		(INVOICE_FILES_DIR / invoice.file_path).unlink(missing_ok=True)
		raise


@api.get(
	"/invoices/{invoice_id}/file",
	responses={404: {"description": "Invoice source file not found."}},
)
def get_invoice_file(
	invoice_id: int,
	db: Annotated[Session, Depends(get_db)],
) -> FileResponse:
	"""Return a stored invoice source for in-browser preview."""
	invoice = load_invoice(db, invoice_id)
	if invoice is None or not invoice.file_path:
		raise HTTPException(status_code=404, detail="Invoice source file not found.")

	file_name = Path(invoice.file_path)
	file_path = INVOICE_FILES_DIR / file_name.name
	if file_name.name != invoice.file_path or not file_path.is_file():
		raise HTTPException(status_code=404, detail="Invoice source file not found.")
	media_type = ALLOWED_MIME_TYPES.get(file_path.suffix.casefold())
	if media_type is None:
		raise HTTPException(status_code=404, detail="Invoice source file not found.")
	return FileResponse(file_path, media_type=media_type)


@api.get("/invoices")
def list_invoices(
	db: Annotated[Session, Depends(get_db)],
	status_filter: Annotated[
		Literal["pending_review", "approved", "rejected"] | None,
		Query(alias="status"),
	] = None,
	vendor: str | None = None,
	start_date: date | None = None,
	end_date: date | None = None,
) -> list[InvoiceOut]:
	"""List invoices with optional status, vendor, and date filters."""
	statement = select(Invoice).options(
		selectinload(Invoice.line_items), selectinload(Invoice.flags)
	)
	if status_filter is not None:
		statement = statement.where(Invoice.status == status_filter)
	if vendor:
		statement = statement.where(Invoice.vendor.ilike(f"%{vendor}%"))
	if start_date is not None:
		statement = statement.where(Invoice.invoice_date >= start_date)
	if end_date is not None:
		statement = statement.where(Invoice.invoice_date <= end_date)
	invoices = db.scalars(statement.order_by(Invoice.created_at.desc())).all()
	return [serialize_invoice(invoice) for invoice in invoices]


@api.get("/invoices/{invoice_id}", responses={404: {"description": "Invoice not found."}})
def get_invoice(
	invoice_id: int,
	db: Annotated[Session, Depends(get_db)],
) -> InvoiceOut:
	"""Return an invoice with its line items and flags."""
	invoice = load_invoice(db, invoice_id)
	if invoice is None:
		raise HTTPException(status_code=404, detail=INVOICE_NOT_FOUND)
	return serialize_invoice(invoice)


@api.put(
	"/invoices/{invoice_id}",
	responses={
		404: {"description": "Invoice not found."},
		409: {"description": "Only pending invoices can be edited."},
		500: {"description": "The invoice corrections could not be saved."},
	},
)
def update_invoice(
	invoice_id: int,
	correction: InvoiceUpdate,
	db: Annotated[Session, Depends(get_db)],
) -> InvoiceOut:
	"""Update extracted invoice fields and recalculate anomaly flags."""
	invoice = load_invoice(db, invoice_id)
	if invoice is None:
		raise HTTPException(status_code=404, detail=INVOICE_NOT_FOUND)
	if invoice.status != "pending_review":
		raise HTTPException(status_code=409, detail="Only pending invoices can be edited.")

	invoice.vendor = correction.vendor
	invoice.invoice_number = correction.invoice_number
	invoice.invoice_date = correction.invoice_date
	invoice.subtotal = correction.subtotal
	invoice.tax_amount = correction.tax_amount
	invoice.total = correction.total
	invoice.currency = correction.currency
	invoice.line_items = [
		LineItem(
			description=item.description,
			quantity=item.quantity,
			unit_price=item.unit_price,
			line_total=item.line_total,
		)
		for item in correction.line_items
	]
	invoice.flags.clear()
	history = list(
		db.scalars(select(Invoice).where(Invoice.id != invoice_id)).all()
	)
	try:
		db.flush()
		db.add_all(run_all_rules(invoice, history))
		db.commit()
	except SQLAlchemyError as error:
		db.rollback()
		raise HTTPException(
			status_code=500,
			detail="Could not save the invoice corrections.",
		) from error

	updated_invoice = load_invoice(db, invoice_id)
	if updated_invoice is None:
		raise HTTPException(status_code=404, detail=INVOICE_NOT_FOUND)
	return serialize_invoice(updated_invoice)


@api.post(
	"/invoices/{invoice_id}/review",
	responses={
		404: {"description": "Invoice not found."},
		500: {"description": "The invoice review could not be saved."},
	},
)
def review_invoice(
	invoice_id: int,
	review: ReviewRequest,
	db: Annotated[Session, Depends(get_db)],
) -> InvoiceOut:
	"""Approve or reject an invoice and resolve its current flags."""
	invoice = load_invoice(db, invoice_id)
	if invoice is None:
		raise HTTPException(status_code=404, detail=INVOICE_NOT_FOUND)
	invoice.status = "approved" if review.decision == "approve" else "rejected"
	for flag in invoice.flags:
		if not flag.resolved:
			flag.resolved = True
			flag.reviewer_note = review.note
	try:
		db.commit()
	except SQLAlchemyError as error:
		db.rollback()
		raise HTTPException(status_code=500, detail="Could not save the invoice review.") from error
	reviewed_invoice = load_invoice(db, invoice_id)
	if reviewed_invoice is None:
		raise HTTPException(status_code=404, detail=INVOICE_NOT_FOUND)
	return serialize_invoice(reviewed_invoice)


@api.get("/reports/summary")
def report_summary(db: Annotated[Session, Depends(get_db)]) -> ReportSummary:
	"""Summarize invoice spend by vendor and month plus unresolved flag count."""
	invoices = db.scalars(select(Invoice).where(Invoice.total.is_not(None))).all()
	vendor_spend: defaultdict[str, Decimal] = defaultdict(Decimal)
	monthly_spend: defaultdict[str, Decimal] = defaultdict(Decimal)
	for invoice in invoices:
		vendor_spend[invoice.vendor or "Unknown"] += invoice.total
		if invoice.invoice_date is not None:
			monthly_spend[invoice.invoice_date.strftime("%Y-%m")] += invoice.total

	flagged_count = db.scalar(
		select(func.count(Flag.id)).where(Flag.resolved.is_(False))
	) or 0
	return ReportSummary.model_validate({
		"spend_by_vendor": [
			{"vendor": vendor, "total": total}
			for vendor, total in sorted(vendor_spend.items())
		],
		"spend_by_month": [
			{"month": month, "total": total}
			for month, total in sorted(monthly_spend.items())
		],
		"flagged_count": flagged_count,
	})


@api.get("/reports/kpis")
def report_kpis(db: Annotated[Session, Depends(get_db)]) -> DashboardReport:
	"""Return dashboard KPIs, chart series, and recent flagged invoices."""
	return DashboardReport.model_validate(build_dashboard_report(db))


@api.get("/reports/export.csv")
def export_invoices_csv(db: Annotated[Session, Depends(get_db)]) -> StreamingResponse:
	"""Export invoice data and flag counts as CSV."""
	invoices = db.scalars(
		select(Invoice).options(selectinload(Invoice.flags)).order_by(Invoice.id)
	).all()
	output = io.StringIO()
	writer = csv.writer(output)
	writer.writerow(
		["id", "vendor", "invoice_number", "invoice_date", "subtotal", "tax_amount", "total", "currency", "status", "flag_count"]
	)
	for invoice in invoices:
		writer.writerow(
			[
				invoice.id,
				invoice.vendor,
				invoice.invoice_number,
				invoice.invoice_date,
				invoice.subtotal,
				invoice.tax_amount,
				invoice.total,
				invoice.currency,
				invoice.status,
				len(invoice.flags),
			]
		)
	return StreamingResponse(
		iter([output.getvalue()]),
		media_type="text/csv",
		headers={"Content-Disposition": "attachment; filename=invoices.csv"},
	)


app.include_router(api)
