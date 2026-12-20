let invoices = [];
let sortField = "invoice_date";
let sortDirection = "desc";

const escapeInvoiceText = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
	"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

function invoiceMoney(amount, currency) {
	if (amount === null || amount === undefined) return "—";
	try {
		return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format(Number(amount));
	} catch {
		return `${currency || ""} ${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim();
	}
}

function invoiceDate(value) {
	return value
		? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
		: "—";
}

function invoiceStatus(status) {
	const value = status || "pending_review";
	return `<span class="status ${escapeInvoiceText(value)}">${escapeInvoiceText(value.replaceAll("_", " "))}</span>`;
}

function highestSeverity(flags = []) {
	const levels = { high: 3, medium: 2, low: 1 };
	return flags.reduce((highest, flag) => (levels[flag.severity] || 0) > (levels[highest] || 0) ? flag.severity : highest, "");
}

function flagCountBadge(flags = []) {
	if (!flags.length) return '<span class="muted-cell">None</span>';
	const severity = highestSeverity(flags);
	const label = `${flags.length} ${flags.length === 1 ? "flag" : "flags"}`;
	return `<span class="severity-badge ${escapeInvoiceText(severity)}">${escapeInvoiceText(label)}</span>`;
}

function showInvoiceError(message) {
	const banner = document.querySelector("#page-error");
	banner.textContent = message;
	banner.hidden = false;
}

async function responseError(response) {
	let detail = "";
	try {
		const body = await response.json();
		detail = typeof body.detail === "string" ? body.detail : "";
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
	}
	return detail || `Request failed (${response.status}).`;
}

function updateInvoiceCount(count) {
	document.querySelector("#invoice-count").textContent = `${count} ${count === 1 ? "invoice" : "invoices"}`;
	const pending = invoices.filter((invoice) => invoice.status === "pending_review").length;
	const badge = document.querySelector("#queue-count");
	badge.textContent = pending;
	badge.hidden = pending === 0;
}

function sortInvoices(rows) {
	return [...rows].sort((first, second) => {
		const a = sortField === "flag_count" ? first.flags.length : first[sortField];
		const b = sortField === "flag_count" ? second.flags.length : second[sortField];
		const comparison = sortField === "total" || sortField === "flag_count"
			? (Number(a ?? 0) - Number(b ?? 0))
			: String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true, sensitivity: "base" });
		return comparison * (sortDirection === "asc" ? 1 : -1);
	});
}

function renderInvoiceRows() {
	const search = document.querySelector("#invoice-search").value.trim().toLocaleLowerCase();
	const status = document.querySelector("#invoice-status-filter").value;
	const rows = sortInvoices(invoices.filter((invoice) => {
		const matchesStatus = !status || invoice.status === status;
		const text = `${invoice.vendor || ""} ${invoice.invoice_number || ""}`.toLocaleLowerCase();
		return matchesStatus && text.includes(search);
	}));
	const body = document.querySelector("#invoice-rows");
	if (!rows.length) {
		const message = invoices.length ? "No invoices match these filters." : "No invoices yet. Upload an invoice to get started.";
		body.innerHTML = `<tr><td class="table-message" colspan="6">${message}</td></tr>`;
		return;
	}
	body.innerHTML = rows.map((invoice) => `<tr>
		<td><a class="table-link" href="#invoice/${invoice.id}">${escapeInvoiceText(invoice.vendor || "Unknown vendor")}</a></td>
		<td><a class="table-link" href="#invoice/${invoice.id}">${escapeInvoiceText(invoice.invoice_number || `#${invoice.id}`)}</a></td>
		<td>${invoiceDate(invoice.invoice_date)}</td>
		<td class="numeric">${invoiceMoney(invoice.total, invoice.currency)}</td>
		<td>${invoiceStatus(invoice.status)}</td>
		<td class="numeric">${flagCountBadge(invoice.flags)}</td>
	</tr>`).join("");
}

function updateSortIndicators() {
	document.querySelectorAll("[data-sort]").forEach((button) => {
		const header = button.closest("th");
		const active = button.dataset.sort === sortField;
		header.setAttribute("aria-sort", active ? (sortDirection === "asc" ? "ascending" : "descending") : "none");
		button.setAttribute("aria-label", `${button.textContent}, sort ${active && sortDirection === "asc" ? "descending" : "ascending"}`);
	});
}

async function loadInvoicesPage() {
	const body = document.querySelector("#invoice-rows");
	body.innerHTML = Array.from({ length: 4 }, () => '<tr class="loading-row"><td colspan="6"><span class="row-skeleton"></span></td></tr>').join("");
	try {
		const response = await fetch("/api/invoices", { headers: { Accept: "application/json" } });
		if (!response.ok) throw new Error(await responseError(response));
		invoices = await response.json();
		updateInvoiceCount(invoices.length);
		renderInvoiceRows();
		updateSortIndicators();
	} catch (error) {
		body.innerHTML = '<tr><td class="table-message" colspan="6">Invoices could not be loaded.</td></tr>';
		showInvoiceError(`Invoices could not be loaded. ${error.message}`);
	}
}

function setUploadProgress(percent, message) {
	document.querySelector("#upload-progress").hidden = false;
	document.querySelector("#upload-progress-bar").value = percent;
	document.querySelector("#upload-progress-value").textContent = `${Math.round(percent)}%`;
	document.querySelector("#upload-progress-label").textContent = message;
}

function setUploadBusy(busy) {
	document.querySelector("#invoice-file").disabled = busy;
	document.querySelector("#upload-dropzone").classList.toggle("is-uploading", busy);
}

function uploadInvoice(file) {
	if (!file) return;
	const allowed = /\.(jpe?g|png|pdf)$/i.test(file.name);
	if (!allowed) {
		showInvoiceError("Choose a JPG, PNG, or PDF invoice.");
		return;
	}
	if (file.size > 5 * 1024 * 1024) {
		showInvoiceError("The invoice exceeds the 5 MB upload limit.");
		return;
	}
	document.querySelector("#page-error").hidden = true;
	setUploadBusy(true);
	setUploadProgress(0, "Uploading invoice…");

	const request = new XMLHttpRequest();
	request.open("POST", "/api/invoices");
	request.setRequestHeader("Accept", "application/json");
	request.upload.addEventListener("progress", (event) => {
		if (!event.lengthComputable) return;
		setUploadProgress(Math.min(90, event.loaded / event.total * 90), "Uploading invoice…");
	});
	request.upload.addEventListener("load", () => setUploadProgress(92, "Processing invoice…"));
	request.addEventListener("load", () => {
		if (request.status < 200 || request.status >= 300) {
			let detail = "";
			try {
				detail = JSON.parse(request.responseText).detail || "";
			} catch (error) {
				if (!(error instanceof SyntaxError)) showInvoiceError(error.message);
			}
			showInvoiceError(detail || `Invoice upload failed (${request.status}).`);
			document.querySelector("#upload-progress").hidden = true;
			setUploadBusy(false);
			return;
		}
		try {
			const invoice = JSON.parse(request.responseText);
			invoices.unshift(invoice);
			updateInvoiceCount(invoices.length);
			renderInvoiceRows();
			setUploadProgress(100, "Invoice added to the list.");
			document.querySelector("#invoice-file").value = "";
		} catch (error) {
			showInvoiceError(`Invoice was uploaded, but its response could not be read. ${error.message}`);
		} finally {
			setUploadBusy(false);
		}
	});
	request.addEventListener("error", () => {
		showInvoiceError("Invoice upload failed because the server could not be reached. Try again.");
		document.querySelector("#upload-progress").hidden = true;
		setUploadBusy(false);
	});
	const formData = new FormData();
	formData.append("file", file);
	request.send(formData);
}

function handleInvoiceDrop(event) {
	event.preventDefault();
	document.querySelector("#upload-dropzone").classList.remove("is-dragging");
	uploadInvoice(event.dataTransfer.files[0]);
}

function initializeInvoicePage() {
	const input = document.querySelector("#invoice-file");
	if (!input) return;
	document.querySelector("#invoice-search").addEventListener("input", renderInvoiceRows);
	document.querySelector("#invoice-status-filter").addEventListener("change", renderInvoiceRows);
	document.querySelectorAll("[data-sort]").forEach((button) => {
		button.addEventListener("click", () => {
			if (sortField === button.dataset.sort) sortDirection = sortDirection === "asc" ? "desc" : "asc";
			else {
				sortField = button.dataset.sort;
				sortDirection = sortField === "invoice_date" ? "desc" : "asc";
			}
			updateSortIndicators();
			renderInvoiceRows();
		});
	});
	input.addEventListener("change", () => uploadInvoice(input.files[0]));
	const dropzone = document.querySelector("#upload-dropzone");
	dropzone.addEventListener("dragover", (event) => {
		event.preventDefault();
		dropzone.classList.add("is-dragging");
	});
	dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragging"));
	dropzone.addEventListener("drop", handleInvoiceDrop);
	document.addEventListener("ledgerlens:viewchange", (event) => {
		if (event.detail.view === "invoices") loadInvoicesPage();
	});
	if (location.hash === "#invoices") loadInvoicesPage();
}

initializeInvoicePage();
