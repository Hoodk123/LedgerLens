/** Format an API money string (e.g. "1250.00") for display. */
export function formatMoney(amount: string | number | null | undefined, currency?: string | null): string {
  if (amount === null || amount === undefined || amount === '') return '—'
  const value = Number(amount)
  if (Number.isNaN(value)) return '—'
  const code = currency || 'USD'
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(value)
  } catch {
    // Unknown or malformed currency code from extraction: show the raw code instead of failing.
    return `${code} ${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  }
}

/** Format an ISO date (YYYY-MM-DD) as e.g. "Dec 20, 2026", without timezone shifts. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** Format a YYYY-MM key as a short month label, e.g. "Dec". */
export function formatMonth(key: string): string {
  return new Date(`${key}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short' })
}

/** Turn a rule id like "math_mismatch" into "math mismatch". */
export function prettyRule(rule: string | null | undefined): string {
  return (rule || 'Flagged').replaceAll('_', ' ')
}
