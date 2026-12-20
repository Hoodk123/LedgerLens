const escapeReportText = (value) => String(value ?? "—").replace(/[&<>"']/g, (character) => ({
	"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

function reportMoney(amount) {
	if (amount === null || amount === undefined) return "—";
	return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(amount));
}

function renderReportRows(containerId, rows, labelKey) {
	const container = document.getElementById(containerId);
	if (!rows.length) {
		container.innerHTML = '<div class="empty-state">No report data available.</div>';
		return;
	}
	container.innerHTML = rows.map((row) => `<div class="report-row"><span>${escapeReportText(row[labelKey])}</span><span>${reportMoney(row.total)}</span></div>`).join("");
}

async function reportError(response) {
	try {
		const body = await response.json();
		return typeof body.detail === "string" ? body.detail : `Request failed (${response.status}).`;
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		return `Request failed (${response.status}).`;
	}
}

async function loadReportsPage() {
	document.querySelector("#vendor-report").innerHTML = '<div class="report-skeleton"></div><div class="report-skeleton"></div><div class="report-skeleton"></div>';
	document.querySelector("#month-report").innerHTML = '<div class="report-skeleton"></div><div class="report-skeleton"></div><div class="report-skeleton"></div>';
	try {
		const response = await fetch("/api/reports/summary", { headers: { Accept: "application/json" } });
		if (!response.ok) throw new Error(await reportError(response));
		const report = await response.json();
		renderReportRows("vendor-report", report.spend_by_vendor, "vendor");
		renderReportRows("month-report", report.spend_by_month, "month");
	} catch (error) {
		document.querySelector("#vendor-report").innerHTML = '<div class="empty-state">Report data could not be loaded.</div>';
		document.querySelector("#month-report").innerHTML = '<div class="empty-state">Report data could not be loaded.</div>';
		document.querySelector("#page-error").textContent = `Reports could not be loaded. ${error.message}`;
		document.querySelector("#page-error").hidden = false;
	}
}

async function exportReportCsv(button) {
	const errorBanner = document.querySelector("#page-error");
	button.disabled = true;
	errorBanner.hidden = true;
	try {
		const response = await fetch("/api/reports/export.csv");
		if (!response.ok) throw new Error(await reportError(response));
		const downloadUrl = URL.createObjectURL(await response.blob());
		const downloadLink = document.createElement("a");
		downloadLink.href = downloadUrl;
		downloadLink.download = "invoices.csv";
		downloadLink.hidden = true;
		document.body.append(downloadLink);
		downloadLink.click();
		downloadLink.remove();
		window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
	} catch (error) {
		errorBanner.textContent = `CSV export could not be completed. ${error.message}`;
		errorBanner.hidden = false;
	} finally {
		button.disabled = false;
	}
}

function initializeReportsPage() {
	document.addEventListener("ledgerlens:viewchange", (event) => {
		if (event.detail.view === "reports") loadReportsPage();
	});
	document.querySelector("#export-csv").addEventListener("click", (event) => exportReportCsv(event.currentTarget));
	if (location.hash === "#reports") loadReportsPage();
}

initializeReportsPage();
