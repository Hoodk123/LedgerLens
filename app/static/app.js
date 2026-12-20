const pageTitles = {
	dashboard: "Dashboard",
	invoices: "Invoices",
	"invoice-detail": "Invoice detail",
	queue: "Review Queue",
	reports: "Reports",
};

const charts = {};

const money = (amount, currency = "USD") => {
	if (amount === null || amount === undefined) return "—";
	try {
		return new Intl.NumberFormat("en-US", {
			style: "currency",
			currency: currency || "USD",
			maximumFractionDigits: 2,
		}).format(Number(amount));
	} catch {
		return `${currency || ""} ${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim();
	}
};

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
	"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

const prettyRule = (rule) => String(rule || "Flagged").replaceAll("_", " ");
const displayDate = (value) => value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";

async function getJson(url) {
	const response = await fetch(url, { headers: { Accept: "application/json" } });
	if (!response.ok) {
		let detail = "";
		try {
			const body = await response.json();
			detail = typeof body.detail === "string" ? body.detail : "";
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
		}
		throw new Error(detail || `Request failed (${response.status}).`);
	}
	return response.json();
}

function showError(message) {
	const banner = document.querySelector("#page-error");
	banner.textContent = message;
	banner.hidden = false;
}

function setActiveView(view) {
	const detailMatch = /^invoice\/(\d+)$/.exec(location.hash.slice(1));
	const route = detailMatch
		? { view: "invoice-detail", nav: "invoices", title: pageTitles["invoice-detail"], invoiceId: Number(detailMatch[1]) }
		: { view: pageTitles[view] ? view : "dashboard", nav: pageTitles[view] ? view : "dashboard", title: pageTitles[pageTitles[view] ? view : "dashboard"] };
	document.querySelectorAll(".view").forEach((section) => {
		section.hidden = section.id !== `view-${route.view}`;
	});
	document.querySelectorAll(".nav-link").forEach((link) => {
		const active = link.dataset.view === route.nav;
		link.classList.toggle("is-active", active);
		if (active) link.setAttribute("aria-current", "page");
		else link.removeAttribute("aria-current");
	});
	document.querySelector("#page-title").textContent = route.title;
	document.querySelector("#page-error").hidden = true;
	document.dispatchEvent(new CustomEvent("ledgerlens:viewchange", { detail: route }));
	if (route.view === "dashboard") loadDashboard();
}

function formatFlag(flags) {
	if (!flags?.length) return '<span class="muted-cell">None</span>';
	const flag = flags[0];
	return `<span class="flag-label" title="${escapeHtml(flags.map((item) => item.reason).join("; "))}"><span class="severity-dot ${escapeHtml(flag.severity)}"></span>${escapeHtml(prettyRule(flag.rule))}${flags.length > 1 ? ` +${flags.length - 1}` : ""}</span>`;
}

function formatStatus(status) {
	const name = status || "pending_review";
	return `<span class="status ${escapeHtml(name)}">${escapeHtml(name.replaceAll("_", " "))}</span>`;
}

function renderKpis(kpis) {
	const items = [
		["Total spend this month", money(kpis.month_spend)],
		["Invoices processed", Number(kpis.invoices_processed || 0).toLocaleString("en-US")],
		["Flagged rate", `${Number(kpis.flagged_rate || 0).toFixed(1)}%`],
		["Pending reviews", Number(kpis.pending_reviews || 0).toLocaleString("en-US")],
		["Average invoice value", money(kpis.average_invoice_value)],
	];
	document.querySelector("#kpi-grid").innerHTML = items.map(([label, value]) => `
		<div class="kpi-card"><span class="kpi-label">${escapeHtml(label)}</span><strong class="kpi-value">${escapeHtml(value)}</strong></div>
	`).join("");
}

function chartOptions(currencyAxis = false) {
	return {
		maintainAspectRatio: false,
		plugins: { legend: { display: false }, tooltip: { callbacks: currencyAxis ? { label: (context) => money(context.raw) } : {} } },
		scales: {
			x: { grid: { display: false }, border: { display: false }, ticks: { color: "#788493", font: { family: '"Segoe UI", system-ui, sans-serif', size: 10 } } },
			y: { beginAtZero: true, border: { display: false }, grid: { color: "#edf0f3", drawTicks: false }, ticks: { color: "#788493", padding: 8, font: { family: '"Segoe UI", system-ui, sans-serif', size: 9 }, callback: currencyAxis ? (value) => Number(value).toLocaleString("en-US", { notation: "compact" }) : undefined } },
		},
	};
}

function updateChart(name, canvasId, config) {
	if (charts[name]) charts[name].destroy();
	const canvas = document.getElementById(canvasId);
	if (window.Chart && canvas) charts[name] = new Chart(canvas, config);
}

function renderCharts(data) {
	updateChart("monthly", "monthly-chart", {
		type: "line",
		data: {
			labels: data.monthly_spend.map((item) => new Date(`${item.month}-01T00:00:00`).toLocaleDateString("en-US", { month: "short" })),
			datasets: [{ data: data.monthly_spend.map((item) => Number(item.total)), borderColor: "#2865b0", backgroundColor: "rgba(40, 101, 176, .08)", fill: true, tension: .28, pointRadius: 2, pointHoverRadius: 4, borderWidth: 2 }],
		},
		options: { ...chartOptions(true), interaction: { intersect: false, mode: "index" } },
	});
	const hasVendorSpend = data.top_vendors.length > 0;
	document.querySelector("#vendor-chart-wrap").hidden = !hasVendorSpend;
	document.querySelector("#vendor-empty").hidden = hasVendorSpend;
	if (hasVendorSpend) updateChart("vendors", "vendor-chart", {
		type: "bar",
		data: {
			labels: data.top_vendors.map((item) => item.vendor),
			datasets: [{ data: data.top_vendors.map((item) => Number(item.total)), backgroundColor: "#91a7c0", hoverBackgroundColor: "#2865b0", borderRadius: 2, maxBarThickness: 24 }],
		},
		options: { ...chartOptions(true), indexAxis: "y", scales: { x: chartOptions(true).scales.y, y: { ...chartOptions(true).scales.x, grid: { display: false }, ticks: { ...chartOptions(true).scales.x.ticks, autoSkip: false } } } },
	});
	const hasFlags = data.flags_by_rule.length > 0;
	document.querySelector("#flags-chart-wrap").hidden = !hasFlags;
	document.querySelector("#flags-empty").hidden = hasFlags;
	if (hasFlags) updateChart("flags", "flags-chart", {
		type: "doughnut",
		data: {
			labels: data.flags_by_rule.map((item) => prettyRule(item.rule)),
			datasets: [{ data: data.flags_by_rule.map((item) => item.count), backgroundColor: ["#2865b0", "#8495a8", "#b0bbc7", "#a76e19", "#b94b48", "#5c8d77"], borderColor: "#fff", borderWidth: 2, hoverOffset: 3 }],
		},
		options: { maintainAspectRatio: false, cutout: "68%", plugins: { legend: { position: "bottom", labels: { color: "#596676", boxWidth: 8, boxHeight: 8, padding: 11, usePointStyle: true, pointStyle: "circle", font: { family: '"Segoe UI", system-ui, sans-serif', size: 9 } } } } },
	});
}

function renderRecentFlags(rows) {
	const body = document.querySelector("#recent-flags");
	if (!rows.length) {
		body.innerHTML = '<tr><td class="table-message" colspan="6">No flagged invoices to review.</td></tr>';
		return;
	}
	body.innerHTML = rows.map((invoice) => `<tr>
		<td><a class="table-link" href="#invoice/${invoice.id}">${escapeHtml(invoice.vendor)}</a></td><td><a class="table-link" href="#invoice/${invoice.id}">${escapeHtml(invoice.invoice_number || `#${invoice.id}`)}</a></td>
		<td>${displayDate(invoice.invoice_date)}</td><td class="numeric">${money(invoice.total, invoice.currency)}</td>
		<td>${formatFlag(invoice.flags)}</td><td>${formatStatus(invoice.status)}</td>
	</tr>`).join("");
}

async function loadDashboard() {
	try {
		const data = await getJson("/api/reports/kpis");
		renderKpis(data.kpis);
		renderCharts(data);
		renderRecentFlags(data.recent_flagged_invoices);
		document.querySelector("#queue-count").textContent = data.kpis.pending_reviews;
		document.querySelector("#queue-count").hidden = !data.kpis.pending_reviews;
	} catch (error) {
		document.querySelector("#kpi-grid").innerHTML = "";
		showError(`Dashboard data could not be loaded. ${error.message}`);
	}
}

document.querySelector("#today-label").textContent = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date());
window.addEventListener("hashchange", () => setActiveView(location.hash.slice(1)));
setActiveView(location.hash.slice(1) || "dashboard");