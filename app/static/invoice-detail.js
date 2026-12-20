let detailRequestId = 0;
let currentInvoice = null;

function escapeDetailText(value) {
	return String(value ?? "—").replace(/[&<>"']/g, (character) => ({
		"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
	}[character]));
}

function detailMoney(amount, currency) {
	if (amount === null || amount === undefined) return "—";
	try {
		return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(Number(amount));
	} catch {
		return `${currency || ""} ${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim();
	}
}

function detailDate(value) {
	return value
		? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
		: "—";
}

function showDetailError(message) {
	const banner = document.querySelector("#page-error");
	banner.textContent = message;
	banner.hidden = false;
}

async function detailResponseError(response) {
	try {
		const body = await response.json();
		return typeof body.detail === "string" ? body.detail : `Request failed (${response.status}).`;
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		return `Request failed (${response.status}).`;
	}
}

function renderInvoiceFields(invoice) {
	const fields = [
		["Vendor", invoice.vendor || "Unknown vendor"],
		["Invoice number", invoice.invoice_number],
		["Invoice date", detailDate(invoice.invoice_date)],
		["Subtotal", detailMoney(invoice.subtotal, invoice.currency)],
		["Tax", detailMoney(invoice.tax_amount, invoice.currency)],
		["Total", detailMoney(invoice.total, invoice.currency)],
		["Currency", invoice.currency],
		["Status", (invoice.status || "pending_review").replaceAll("_", " ")],
	];
	document.querySelector(".detail-fields").innerHTML = fields.map(([label, value]) => `
		<div class="detail-field"><span>${escapeDetailText(label)}</span><strong>${escapeDetailText(value)}</strong></div>
	`).join("");
	document.querySelector("#invoice-edit-fields").innerHTML = [
		["Vendor", "vendor", "text", invoice.vendor],
		["Invoice number", "invoice_number", "text", invoice.invoice_number],
		["Invoice date", "invoice_date", "date", invoice.invoice_date],
		["Subtotal", "subtotal", "number", invoice.subtotal],
		["Tax", "tax_amount", "number", invoice.tax_amount],
		["Total", "total", "number", invoice.total],
		["Currency", "currency", "text", invoice.currency],
	].map(([label, name, type, value]) => `
		<label class="edit-field">${escapeDetailText(label)}
			<input name="${name}" type="${type}" value="${escapeDetailText(value ?? "")}"${type === "number" ? ' step="any"' : ""}${name === "currency" ? ' maxlength="3" autocomplete="off"' : ""}>
		</label>
	`).join("");
	document.querySelector("#edit-invoice-button").hidden = invoice.status !== "pending_review";
}

function renderInvoiceLineItems(items = [], currency) {
	const body = document.querySelector(".detail-line-items");
	if (!items.length) {
		body.innerHTML = '<tr><td class="table-message" colspan="5">No line items were extracted.</td></tr>';
	} else {
		body.innerHTML = items.map((item) => `<tr>
			<td>${escapeDetailText(item.description)}</td>
			<td class="numeric">${Number(item.quantity).toLocaleString("en-US")}</td>
			<td class="numeric">${detailMoney(item.unit_price, currency)}</td>
			<td class="numeric">${detailMoney(item.line_total, currency)}</td>
			<td></td>
		</tr>`).join("");
	}
	renderEditableLineItems(items);
}

function editableLineItemRow(item = {}) {
	const fields = [
		["description", "text", item.description ?? "", "Description"],
		["quantity", "number", item.quantity ?? "", "Quantity"],
		["unit_price", "number", item.unit_price ?? "", "Unit price"],
		["line_total", "number", item.line_total ?? "", "Line total"],
	];
	return `<tr class="line-item-edit-row">
		${fields.map(([name, type, value, label]) => `<td><input class="line-item-input" form="invoice-edit-form" name="${name}" aria-label="${label}" type="${type}" value="${escapeDetailText(value)}"${type === "number" ? ' step="any" required' : " required"}></td>`).join("")}
		<td><button class="line-item-remove" type="button" data-remove-line-item aria-label="Remove line item">Remove</button></td>
	</tr>`;
}

function renderEditableLineItems(items = []) {
	const body = document.querySelector(".edit-line-items");
	body.innerHTML = items.length
		? items.map((item) => editableLineItemRow(item)).join("")
		: '<tr class="edit-line-item-empty"><td class="table-message" colspan="5">No line items. Add one if needed.</td></tr>';
}

function setInvoiceEditMode(editing) {
	const isEditable = currentInvoice?.status === "pending_review";
	document.querySelector(".detail-fields").hidden = editing;
	document.querySelector("#invoice-edit-form").hidden = !editing;
	document.querySelector(".detail-line-items").hidden = editing;
	document.querySelector(".edit-line-items").hidden = !editing;
	document.querySelector("#edit-invoice-button").hidden = !isEditable || editing;
	document.querySelector("#add-invoice-line-item").hidden = !editing;
	const feedback = document.querySelector("#invoice-edit-feedback");
	feedback.hidden = true;
	feedback.textContent = "";
	if (!editing && currentInvoice) {
		renderInvoiceFields(currentInvoice);
		renderInvoiceLineItems(currentInvoice.line_items, currentInvoice.currency);
	}
}

async function saveInvoiceCorrections(event) {
	event.preventDefault();
	const form = event.currentTarget;
	const saveButton = document.querySelector("#save-invoice-edit");
	const feedback = document.querySelector("#invoice-edit-feedback");
	const getValue = (name) => {
		const value = form.elements.namedItem(name).value.trim();
		return value || null;
	};
	const correction = {
		vendor: getValue("vendor"),
		invoice_number: getValue("invoice_number"),
		invoice_date: getValue("invoice_date"),
		subtotal: getValue("subtotal"),
		tax_amount: getValue("tax_amount"),
		total: getValue("total"),
		currency: getValue("currency")?.toUpperCase() ?? null,
		line_items: [...document.querySelectorAll(".line-item-edit-row")].map((row) => ({
			description: row.querySelector('[name="description"]').value.trim(),
			quantity: row.querySelector('[name="quantity"]').value,
			unit_price: row.querySelector('[name="unit_price"]').value,
			line_total: row.querySelector('[name="line_total"]').value,
		})),
	};

	saveButton.disabled = true;
	document.querySelector("#cancel-invoice-edit").disabled = true;
	document.querySelector("#add-invoice-line-item").disabled = true;
	feedback.hidden = true;
	try {
		const response = await fetch(`/api/invoices/${currentInvoice.id}`, {
			method: "PUT",
			headers: { "Content-Type": "application/json", Accept: "application/json" },
			body: JSON.stringify(correction),
		});
		if (!response.ok) throw new Error(await detailResponseError(response));
		currentInvoice = await response.json();
		renderInvoiceFields(currentInvoice);
		renderInvoiceLineItems(currentInvoice.line_items, currentInvoice.currency);
		setInvoiceEditMode(false);
		feedback.textContent = "Corrections saved. Anomaly flags were refreshed.";
		feedback.hidden = false;
	} catch (error) {
		feedback.textContent = `Corrections could not be saved. ${error.message}`;
		feedback.hidden = false;
	} finally {
		saveButton.disabled = false;
		document.querySelector("#cancel-invoice-edit").disabled = false;
		document.querySelector("#add-invoice-line-item").disabled = false;
	}
}

function renderInvoiceFlags(flags = []) {
	const container = document.querySelector(".detail-flags");
	if (!flags.length) {
		container.innerHTML = '<p class="empty-state">No flags were detected.</p>';
		return;
	}
	container.innerHTML = flags.map((flag) => `
		<article class="detail-flag">
			<div class="flag-heading"><span class="severity-badge ${escapeDetailText(flag.severity)}">${escapeDetailText(flag.severity)} severity</span><span class="flag-state">${flag.resolved ? "Resolved" : "Needs review"}</span></div>
			<strong>${escapeDetailText(String(flag.rule || "Flag").replaceAll("_", " "))}</strong>
			<p>${escapeDetailText(flag.reason)}</p>
			${flag.reviewer_note ? `<small>Reviewer note: ${escapeDetailText(flag.reviewer_note)}</small>` : ""}
		</article>
	`).join("");
}

function renderInvoiceDocument(invoice) {
	const viewer = document.querySelector(".document-viewer");
	const filename = invoice.file_path || "";
	if (!filename) {
		viewer.innerHTML = '<div class="document-placeholder">No source document is available for this invoice.</div>';
		return;
	}
	const fileUrl = `/api/invoices/${invoice.id}/file`;
	if (/\.pdf$/i.test(filename)) {
		viewer.innerHTML = `<iframe class="document-preview" src="${fileUrl}" title="Invoice PDF preview"></iframe>`;
	} else if (/\.(jpe?g|png)$/i.test(filename)) {
		viewer.innerHTML = `<img class="document-preview document-image" src="${fileUrl}" alt="Uploaded invoice source document">`;
		viewer.querySelector("img").addEventListener("error", () => {
			viewer.innerHTML = '<div class="document-placeholder">Source document preview could not be loaded.</div>';
		}, { once: true });
	} else {
		viewer.innerHTML = '<div class="document-placeholder">This source document cannot be previewed.</div>';
	}
}

async function loadInvoiceDetail(invoiceId) {
	const content = document.querySelector("#invoice-detail-content");
	if (!content || !invoiceId) return;
	const requestId = ++detailRequestId;
	content.classList.add("is-loading");
	document.querySelector(".detail-fields").innerHTML = '<div class="detail-skeleton"></div><div class="detail-skeleton"></div><div class="detail-skeleton"></div>';
	document.querySelector(".detail-flags").innerHTML = '<div class="detail-skeleton"></div>';
	document.querySelector(".detail-line-items").innerHTML = '<tr><td class="table-message" colspan="4">Loading line items…</td></tr>';
	document.querySelector(".document-viewer").innerHTML = '<div class="document-placeholder">Loading invoice…</div>';
	try {
		const response = await fetch(`/api/invoices/${invoiceId}`, { headers: { Accept: "application/json" } });
		if (!response.ok) throw new Error(await detailResponseError(response));
		const invoice = await response.json();
		if (requestId !== detailRequestId) return;
		currentInvoice = invoice;
		document.querySelector("#invoice-detail-heading").textContent = invoice.invoice_number
			? `Invoice ${invoice.invoice_number}`
			: `Invoice #${invoice.id}`;
		renderInvoiceFields(invoice);
		renderInvoiceLineItems(invoice.line_items, invoice.currency);
		renderInvoiceFlags(invoice.flags);
		renderInvoiceDocument(invoice);
		setInvoiceEditMode(false);
	} catch (error) {
		if (requestId !== detailRequestId) return;
		document.querySelector(".detail-fields").innerHTML = "";
		document.querySelector(".detail-flags").innerHTML = '<p class="empty-state">Invoice details could not be loaded.</p>';
		document.querySelector(".detail-line-items").innerHTML = '<tr><td class="table-message" colspan="4">Invoice details could not be loaded.</td></tr>';
		document.querySelector(".document-viewer").innerHTML = '<div class="document-placeholder">Invoice preview could not be loaded.</div>';
		showDetailError(`Invoice details could not be loaded. ${error.message}`);
	} finally {
		if (requestId === detailRequestId) content.classList.remove("is-loading");
	}
}

function initializeInvoiceDetailPage() {
	document.addEventListener("ledgerlens:viewchange", (event) => {
		if (event.detail.view === "invoice-detail") loadInvoiceDetail(event.detail.invoiceId);
	});
	document.querySelector("#edit-invoice-button").addEventListener("click", () => {
		document.querySelector("#invoice-edit-feedback").hidden = true;
		setInvoiceEditMode(true);
	});
	document.querySelector("#cancel-invoice-edit").addEventListener("click", () => {
		setInvoiceEditMode(false);
	});
	document.querySelector("#invoice-edit-form").addEventListener("submit", saveInvoiceCorrections);
	document.querySelector("#add-invoice-line-item").addEventListener("click", () => {
		const emptyRow = document.querySelector(".edit-line-item-empty");
		if (emptyRow) emptyRow.remove();
		const body = document.querySelector(".edit-line-items");
		body.insertAdjacentHTML("beforeend", editableLineItemRow());
		body.querySelector(".line-item-edit-row:last-child input").focus();
	});
	document.querySelector(".edit-line-items").addEventListener("click", (event) => {
		const removeButton = event.target.closest("[data-remove-line-item]");
		if (!removeButton) return;
		removeButton.closest("tr").remove();
		if (!document.querySelector(".line-item-edit-row")) renderEditableLineItems();
	});
	const match = /^#invoice\/(\d+)$/.exec(location.hash);
	if (match) loadInvoiceDetail(Number(match[1]));
}

initializeInvoiceDetailPage();
