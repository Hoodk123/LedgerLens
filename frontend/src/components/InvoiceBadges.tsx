import type { FlagBrief, InvoiceStatus } from '../api/client'
import { prettyRule } from '../lib/format'

export function FlagLabel({ flags }: { flags: FlagBrief[] }) {
  const [first] = flags
  if (!first) return <span className="muted-cell">None</span>
  return (
    <span className="flag-label" title={flags.map((flag) => flag.reason).join('; ')}>
      <span className={`severity-dot ${first.severity}`} />
      {prettyRule(first.rule)}
      {flags.length > 1 ? ` +${flags.length - 1}` : ''}
    </span>
  )
}

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  return <span className={`status ${status}`}>{status.replaceAll('_', ' ')}</span>
}
