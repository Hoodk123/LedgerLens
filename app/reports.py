"""Invoice reporting and CSV export."""

from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Invoice

ZERO_AMOUNT = Decimal("0.00")
CENT = Decimal("0.01")


def calculate_month_spend(invoices: list[Invoice], today: date) -> Decimal:
	"""Sum invoice totals dated within the current calendar month."""
	return sum(
		(
			invoice.total or ZERO_AMOUNT
			for invoice in invoices
			if invoice.invoice_date is not None
			and invoice.invoice_date.year == today.year
			and invoice.invoice_date.month == today.month
		),
		ZERO_AMOUNT,
	)


def calculate_flagged_rate(invoices: list[Invoice]) -> float:
	"""Return the percentage of invoices with at least one anomaly flag."""
	if not invoices:
		return 0.0
	flagged_count = sum(bool(invoice.flags) for invoice in invoices)
	return round(flagged_count / len(invoices) * 100, 1)


def calculate_average_invoice_value(invoices: list[Invoice]) -> Decimal:
	"""Return the average of known invoice totals, rounded to cents."""
	totals = [invoice.total for invoice in invoices if invoice.total is not None]
	if not totals:
		return ZERO_AMOUNT
	return (sum(totals, ZERO_AMOUNT) / len(totals)).quantize(CENT, rounding=ROUND_HALF_UP)


def month_key(year: int, month: int) -> str:
	"""Format a year and month for report labels."""
	return f"{year:04d}-{month:02d}"


def recent_month_keys(today: date, count: int = 6) -> list[str]:
	"""Return chronological month keys ending with the current month."""
	keys: list[str] = []
	for offset in range(count - 1, -1, -1):
		month_index = today.year * 12 + today.month - 1 - offset
		year, month_index = divmod(month_index, 12)
		keys.append(month_key(year, month_index + 1))
	return keys


def calculate_monthly_spend(invoices: list[Invoice], today: date) -> list[dict[str, object]]:
	"""Aggregate invoice totals into the last six calendar months."""
	spend: defaultdict[str, Decimal] = defaultdict(lambda: ZERO_AMOUNT)
	for invoice in invoices:
		if invoice.total is not None and invoice.invoice_date is not None:
			key = month_key(invoice.invoice_date.year, invoice.invoice_date.month)
			spend[key] += invoice.total
	return [{"month": key, "total": spend[key]} for key in recent_month_keys(today)]


def calculate_top_vendors(invoices: list[Invoice]) -> list[dict[str, object]]:
	"""Return the five vendors with the highest recorded invoice spend."""
	spend: defaultdict[str, Decimal] = defaultdict(lambda: ZERO_AMOUNT)
	for invoice in invoices:
		if invoice.total is not None:
			spend[invoice.vendor or "Unknown"] += invoice.total
	return [
		{"vendor": vendor, "total": total}
		for vendor, total in sorted(spend.items(), key=lambda item: (-item[1], item[0]))[:5]
	]


def calculate_flag_counts(invoices: list[Invoice]) -> list[dict[str, object]]:
	"""Count anomaly flags by rule."""
	counts = Counter(flag.rule for invoice in invoices for flag in invoice.flags)
	return [
		{"rule": rule, "count": count}
		for rule, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
	]


def recent_flagged_invoices(invoices: list[Invoice]) -> list[dict[str, object]]:
	"""Serialize the five most recently created invoices with flags."""
	flagged = [invoice for invoice in invoices if invoice.flags]
	flagged.sort(key=lambda invoice: (invoice.created_at is not None, invoice.created_at), reverse=True)
	return [
		{
			"id": invoice.id,
			"vendor": invoice.vendor or "Unknown vendor",
			"invoice_number": invoice.invoice_number,
			"invoice_date": invoice.invoice_date.isoformat() if invoice.invoice_date else None,
			"total": invoice.total,
			"currency": invoice.currency,
			"status": invoice.status,
			"flags": [
				{"rule": flag.rule, "severity": flag.severity, "reason": flag.reason}
				for flag in invoice.flags
			],
		}
		for invoice in flagged[:5]
	]


def build_dashboard_report(db: Session, today: date | None = None) -> dict[str, object]:
	"""Build KPI, chart, and recent-flag data for the finance dashboard."""
	current_date = today or date.today()
	invoices = list(
		db.scalars(
			select(Invoice)
			.options(selectinload(Invoice.flags))
			.order_by(Invoice.created_at.desc())
		).all()
	)
	pending_reviews = sum(invoice.status == "pending_review" for invoice in invoices)
	return {
		"kpis": {
			"month_spend": calculate_month_spend(invoices, current_date),
			"invoices_processed": len(invoices),
			"flagged_rate": calculate_flagged_rate(invoices),
			"pending_reviews": pending_reviews,
			"average_invoice_value": calculate_average_invoice_value(invoices),
		},
		"monthly_spend": calculate_monthly_spend(invoices, current_date),
		"top_vendors": calculate_top_vendors(invoices),
		"flags_by_rule": calculate_flag_counts(invoices),
		"recent_flagged_invoices": recent_flagged_invoices(invoices),
	}