let reviewInvoices = [];

const escapeReviewText = (value) => String(value ?? "—").replace(/[&<>"']/g, (character) => ({
	"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

function reviewMoney(amount, currency) {
	if (amount === null || amount === undefined) return "—";
	try {
		return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(Number(amount));
	} catch {
		return `${currency || ""} ${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim();
	}
}

function reviewDate(value) {
	return value
		? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
		: "—";
}

function unresolvedFlags(invoice) {
	return (invoice.flags || []).filter((flag) => !flag.resolved);
}

function severityRank(flags) {
	const rank = { high: 3, medium: 2, low: 1 };
	return Math.max(0, ...flags.map((flag) => rank[flag.severity] || 0));
}

function updatePendingCount(count) {
	document.querySelector("#pending-label").textContent = `${count} pending`;
	const badge = document.querySelector("#queue-count");
	badge.textContent = count;
	badge.hidden = count === 0;
}

function renderReviewRows() {
	const body = document.querySelector("#queue-rows");
	const rows = reviewInvoices
		.filter((invoice) => unresolvedFlags(invoice).length)
		.sort((first, second) => severityRank(unresolvedFlags(second)) - severityRank(unresolvedFlags(first)));
	updatePendingCount(rows.length);
	if (!rows.length) {
		body.innerHTML = '<tr><td class="table-message" colspan="8">No flagged invoices are awaiting review.</td></tr>';
		return;
	}
	body.innerHTML = rows.map((invoice) => {
		const flags = unresolvedFlags(invoice);
		const severity = ["high", "medium", "low"].find((level) => flags.some((flag) => flag.severity === level)) || "low";
		const noteId = `review-note-${invoice.id}`;
		return `<tr data-review-row="${invoice.id}">
			<td><span class="severity-badge ${escapeReviewText(severity)}">${escapeReviewText(severity)} priority</span></td>
			<td><a class="table-link" href="#invoice/${invoice.id}">${escapeReviewText(invoice.vendor || "Unknown vendor")}</a></td>
			<td><a class="table-link" href="#invoice/${invoice.id}">${escapeReviewText(invoice.invoice_number || `#${invoice.id}`)}</a></td>
			<td>${reviewDate(invoice.invoice_date)}</td>
			<td class="numeric">${reviewMoney(invoice.total, invoice.currency)}</td>
			<td><ul class="queue-reasons">${flags.map((flag) => `<li><span class="severity-dot ${escapeReviewText(flag.severity)}"></span>${escapeReviewText(flag.reason)}</li>`).join("")}</ul></td>
			<td><label class="visually-hidden" for="${noteId}">Reviewer note for ${escapeReviewText(invoice.vendor || "invoice")}</label><textarea class="queue-note" id="${noteId}" rows="2" placeholder="Optional note"></textarea></td>
			<td><div class="decision-actions"><button class="button button-primary" type="button" data-review-decision="approve" data-invoice-id="${invoice.id}">Approve</button><button class="button button-secondary" type="button" data-review-decision="reject" data-invoice-id="${invoice.id}">Reject</button></div><p class="row-error" role="alert" hidden></p></td>
		</tr>`;
	}).join("");
}

async function reviewError(response) {
	try {
		const body = await response.json();
		return typeof body.detail === "string" ? body.detail : `Review could not be saved (${response.status}).`;
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		return `Review could not be saved (${response.status}).`;
	}
}

async function loadReviewQueue() {
	const body = document.querySelector("#queue-rows");
	body.innerHTML = Array.from({ length: 3 }, () => '<tr class="loading-row"><td colspan="8"><span class="row-skeleton"></span></td></tr>').join("");
	try {
		const response = await fetch("/api/invoices?status=pending_review", { headers: { Accept: "application/json" } });
		if (!response.ok) throw new Error(await reviewError(response));
		reviewInvoices = await response.json();
		renderReviewRows();
	} catch (error) {
		body.innerHTML = '<tr><td class="table-message" colspan="8">Review queue could not be loaded.</td></tr>';
		document.querySelector("#page-error").textContent = `Review queue could not be loaded. ${error.message}`;
		document.querySelector("#page-error").hidden = false;
	}
}

async function submitReviewDecision(button) {
	const invoiceId = Number(button.dataset.invoiceId);
	const row = button.closest("[data-review-row]");
	const actionButtons = row.querySelectorAll("[data-review-decision]");
	actionButtons.forEach((action) => { action.disabled = true; });
	row.querySelector(".row-error").hidden = true;
	try {
		const response = await fetch(`/api/invoices/${invoiceId}/review`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Accept: "application/json" },
			body: JSON.stringify({
				decision: button.dataset.reviewDecision,
				note: row.querySelector("textarea").value.trim() || null,
			}),
		});
		if (!response.ok) throw new Error(await reviewError(response));
		reviewInvoices = reviewInvoices.filter((invoice) => invoice.id !== invoiceId);
		row.remove();
		const remaining = reviewInvoices.filter((invoice) => unresolvedFlags(invoice).length).length;
		updatePendingCount(remaining);
		if (!remaining) {
			document.querySelector("#queue-rows").innerHTML = '<tr><td class="table-message" colspan="8">No flagged invoices are awaiting review.</td></tr>';
		}
	} catch (error) {
		const message = row.querySelector(".row-error");
		message.textContent = `Decision could not be saved. ${error.message}`;
		message.hidden = false;
		actionButtons.forEach((action) => { action.disabled = false; });
	}
}

function initializeReviewQueue() {
	document.addEventListener("ledgerlens:viewchange", (event) => {
		if (event.detail.view === "queue") loadReviewQueue();
	});
	document.addEventListener("click", (event) => {
		const button = event.target.closest("[data-review-decision]");
		if (button) submitReviewDecision(button);
	});
	if (location.hash === "#queue") loadReviewQueue();
}

initializeReviewQueue();
