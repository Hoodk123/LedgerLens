"""Typed API response models.

These define the exact shape of every JSON response. FastAPI publishes them in
the OpenAPI schema, which the frontend uses to generate its typed API client,
so a change here shows up as a compile error in the UI instead of a runtime bug.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict

InvoiceStatus = Literal["pending_review", "approved", "rejected"]
FlagSeverity = Literal["low", "medium", "high"]


class LineItemOut(BaseModel):
	model_config = ConfigDict(from_attributes=True)

	id: int
	description: str
	quantity: Decimal
	unit_price: Decimal
	line_total: Decimal


class FlagOut(BaseModel):
	model_config = ConfigDict(from_attributes=True)

	id: int
	rule: str
	severity: FlagSeverity
	reason: str
	resolved: bool
	reviewer_note: str | None


class InvoiceOut(BaseModel):
	model_config = ConfigDict(from_attributes=True)

	id: int
	vendor: str | None
	invoice_number: str | None
	invoice_date: date | None
	subtotal: Decimal | None
	tax_amount: Decimal | None
	total: Decimal | None
	currency: str | None
	file_path: str | None
	status: InvoiceStatus
	created_at: datetime
	line_items: list[LineItemOut]
	flags: list[FlagOut]


class VendorSpend(BaseModel):
	vendor: str
	total: Decimal


class MonthSpend(BaseModel):
	month: str
	total: Decimal


class ReportSummary(BaseModel):
	spend_by_vendor: list[VendorSpend]
	spend_by_month: list[MonthSpend]
	flagged_count: int


class DashboardKpis(BaseModel):
	month_spend: Decimal
	invoices_processed: int
	flagged_rate: float
	pending_reviews: int
	average_invoice_value: Decimal


class RuleCount(BaseModel):
	rule: str
	count: int


class FlagBrief(BaseModel):
	rule: str
	severity: FlagSeverity
	reason: str


class FlaggedInvoiceSummary(BaseModel):
	id: int
	vendor: str
	invoice_number: str | None
	invoice_date: date | None
	total: Decimal | None
	currency: str | None
	status: InvoiceStatus
	flags: list[FlagBrief]


class DashboardReport(BaseModel):
	kpis: DashboardKpis
	monthly_spend: list[MonthSpend]
	top_vendors: list[VendorSpend]
	flags_by_rule: list[RuleCount]
	recent_flagged_invoices: list[FlaggedInvoiceSummary]
