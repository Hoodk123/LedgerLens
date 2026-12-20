import { Bar, Doughnut, Line } from 'react-chartjs-2'
import type { DashboardReport } from '../api/client'
import { useDashboard } from '../api/queries'
import { chartColors, flagsOptions, monthlySpendOptions, vendorSpendOptions } from '../components/charts'
import { Icon } from '../components/Icon'
import { FlagLabel, StatusBadge } from '../components/InvoiceBadges'
import { formatDate, formatMoney, formatMonth, prettyRule } from '../lib/format'

export function Dashboard() {
  const { data, error, isPending } = useDashboard()

  return (
    <section className="view" aria-labelledby="page-title">
      <div className="section-heading">
        <div>
          <h2>Overview</h2>
          <p>Current activity across invoice processing.</p>
        </div>
        <span className="period-label">
          <span className="period-dot" />
          This month
        </span>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          Dashboard data could not be loaded. {error.message}
        </div>
      )}

      <Kpis data={data} isPending={isPending} />
      {data && <Charts data={data} />}
      <RecentFlagged data={data} isPending={isPending} />
    </section>
  )
}

function Kpis({ data, isPending }: { data?: DashboardReport; isPending: boolean }) {
  if (isPending) {
    return (
      <div className="kpi-grid" aria-busy="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="kpi-card skeleton" />
        ))}
      </div>
    )
  }
  if (!data) return null
  const { kpis } = data
  const items: [string, string][] = [
    ['Total spend this month', formatMoney(kpis.month_spend)],
    ['Invoices processed', kpis.invoices_processed.toLocaleString('en-US')],
    ['Flagged rate', `${kpis.flagged_rate.toFixed(1)}%`],
    ['Pending reviews', kpis.pending_reviews.toLocaleString('en-US')],
    ['Average invoice value', formatMoney(kpis.average_invoice_value)],
  ]
  return (
    <div className="kpi-grid" aria-live="polite">
      {items.map(([label, value]) => (
        <div key={label} className="kpi-card">
          <span className="kpi-label">{label}</span>
          <strong className="kpi-value">{value}</strong>
        </div>
      ))}
    </div>
  )
}

function Charts({ data }: { data: DashboardReport }) {
  return (
    <div className="chart-grid">
      <article className="panel chart-panel chart-wide">
        <PanelHeading title="Monthly spend" subtitle="Invoice totals by invoice date" unit="AMOUNT" />
        <div className="chart-wrap">
          <Line
            aria-label="Monthly spend trend"
            role="img"
            options={monthlySpendOptions}
            data={{
              labels: data.monthly_spend.map((item) => formatMonth(item.month)),
              datasets: [
                {
                  data: data.monthly_spend.map((item) => Number(item.total)),
                  borderColor: chartColors.blue,
                  backgroundColor: chartColors.blueFill,
                  fill: true,
                  tension: 0.28,
                  pointRadius: 2,
                  pointHoverRadius: 4,
                  borderWidth: 2,
                },
              ],
            }}
          />
        </div>
      </article>

      <article className="panel chart-panel">
        <PanelHeading title="Spend by vendor" subtitle="Top five by total invoice value" unit="AMOUNT" />
        {data.top_vendors.length > 0 ? (
          <div className="chart-wrap">
            <Bar
              aria-label="Spend by top vendors"
              role="img"
              options={vendorSpendOptions}
              data={{
                labels: data.top_vendors.map((item) => item.vendor),
                datasets: [
                  {
                    data: data.top_vendors.map((item) => Number(item.total)),
                    backgroundColor: chartColors.bar,
                    hoverBackgroundColor: chartColors.blue,
                    borderRadius: 2,
                    maxBarThickness: 24,
                  },
                ],
              }}
            />
          </div>
        ) : (
          <div className="empty-chart">No invoice spend recorded</div>
        )}
      </article>

      <article className="panel chart-panel">
        <PanelHeading title="Flags by rule" subtitle="All detected invoice flags" unit="FLAGS" />
        {data.flags_by_rule.length > 0 ? (
          <div className="chart-wrap">
            <Doughnut
              aria-label="Invoice flags by rule"
              role="img"
              options={flagsOptions}
              data={{
                labels: data.flags_by_rule.map((item) => prettyRule(item.rule)),
                datasets: [
                  {
                    data: data.flags_by_rule.map((item) => item.count),
                    backgroundColor: chartColors.palette,
                    borderColor: '#fff',
                    borderWidth: 2,
                    hoverOffset: 3,
                  },
                ],
              }}
            />
          </div>
        ) : (
          <div className="empty-chart">No flags recorded</div>
        )}
      </article>
    </div>
  )
}

function RecentFlagged({ data, isPending }: { data?: DashboardReport; isPending: boolean }) {
  const rows = data?.recent_flagged_invoices ?? []
  return (
    <article className="panel table-panel">
      <div className="panel-heading table-heading">
        <div>
          <h3>Recently flagged</h3>
          <p>Latest invoices requiring attention</p>
        </div>
        <a className="text-link" href="/#queue">
          Review queue <Icon name="arrow" />
        </a>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Vendor</th>
              <th>Invoice</th>
              <th>Invoice date</th>
              <th className="numeric">Amount</th>
              <th>Flag</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {isPending ? (
              <tr>
                <td className="table-message" colSpan={6}>Loading dashboard data...</td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td className="table-message" colSpan={6}>No flagged invoices to review.</td>
              </tr>
            ) : (
              rows.map((invoice) => {
                // Invoice detail still lives in the old UI until it is migrated.
                const detailHref = `/#invoice/${invoice.id}`
                return (
                  <tr key={invoice.id}>
                    <td><a className="table-link" href={detailHref}>{invoice.vendor}</a></td>
                    <td><a className="table-link" href={detailHref}>{invoice.invoice_number || `#${invoice.id}`}</a></td>
                    <td>{formatDate(invoice.invoice_date)}</td>
                    <td className="numeric">{formatMoney(invoice.total, invoice.currency)}</td>
                    <td><FlagLabel flags={invoice.flags} /></td>
                    <td><StatusBadge status={invoice.status} /></td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </article>
  )
}

function PanelHeading({ title, subtitle, unit }: { title: string; subtitle: string; unit: string }) {
  return (
    <div className="panel-heading">
      <div>
        <h3>{title}</h3>
        <p>{subtitle}</p>
      </div>
      <span className="chart-unit">{unit}</span>
    </div>
  )
}
