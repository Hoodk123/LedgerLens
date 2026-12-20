import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DashboardReport } from '../api/client'
import { Dashboard } from './Dashboard'

// Canvas charts don't render in jsdom; replace them with labelled placeholders.
vi.mock('react-chartjs-2', () => {
  const Stub = (props: { 'aria-label'?: string }) => <div role="img" aria-label={props['aria-label']} />
  return { Line: Stub, Bar: Stub, Doughnut: Stub }
})

const report: DashboardReport = {
  kpis: {
    month_spend: '1250.50',
    invoices_processed: 3,
    flagged_rate: 66.7,
    pending_reviews: 2,
    average_invoice_value: '416.83',
  },
  monthly_spend: [{ month: '2026-12', total: '1250.50' }],
  top_vendors: [{ vendor: 'Acme', total: '1250.50' }],
  flags_by_rule: [{ rule: 'math_mismatch', count: 2 }],
  recent_flagged_invoices: [
    {
      id: 7,
      vendor: 'Acme',
      invoice_number: 'A-100',
      invoice_date: '2026-12-01',
      total: '1250.50',
      currency: 'USD',
      status: 'pending_review',
      flags: [
        { rule: 'math_mismatch', severity: 'high', reason: 'Totals differ' },
        { rule: 'new_vendor', severity: 'low', reason: 'First invoice' },
      ],
    },
  ],
}

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('Dashboard', () => {
  it('shows KPIs, charts and recently flagged invoices from the API', async () => {
    const fetchMock = vi.fn(async () => Response.json(report))
    vi.stubGlobal('fetch', fetchMock)

    renderDashboard()

    expect(await screen.findByText('$1,250.50', { selector: '.kpi-value' })).toBeInTheDocument()
    expect(screen.getByText('66.7%')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Spend by top vendors' })).toBeInTheDocument()
    expect(screen.getByText('A-100').closest('a')).toHaveAttribute('href', '/#invoice/7')
    expect(screen.getByText('math mismatch +1')).toBeInTheDocument()
    const [request] = fetchMock.mock.calls[0] as unknown as [Request]
    expect(new URL(request.url).pathname).toBe('/api/reports/kpis')
  })

  it('shows the backend error message when the API fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ detail: 'Database offline.' }, { status: 500 })))

    renderDashboard()

    expect(await screen.findByRole('alert')).toHaveTextContent('Database offline.')
  })

  it('shows empty states when there is no data yet', async () => {
    const empty: DashboardReport = { ...report, top_vendors: [], flags_by_rule: [], recent_flagged_invoices: [] }
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(empty)))

    renderDashboard()

    expect(await screen.findByText('No invoice spend recorded')).toBeInTheDocument()
    expect(screen.getByText('No flags recorded')).toBeInTheDocument()
    expect(screen.getByText('No flagged invoices to review.')).toBeInTheDocument()
  })
})
