import { describe, expect, it } from 'vitest'
import { formatDate, formatMoney, prettyRule } from './format'

describe('formatMoney', () => {
  it('formats API decimal strings as currency', () => {
    expect(formatMoney('1250.5', 'USD')).toBe('$1,250.50')
  })

  it('shows a dash for missing amounts', () => {
    expect(formatMoney(null)).toBe('—')
    expect(formatMoney(undefined)).toBe('—')
  })

  it('falls back to the raw code when extraction returned an invalid currency', () => {
    expect(formatMoney('10', 'NOT-A-CODE')).toBe('NOT-A-CODE 10')
  })
})

describe('formatDate', () => {
  it('formats ISO dates without shifting the day', () => {
    expect(formatDate('2026-01-01')).toBe('Jan 1, 2026')
  })

  it('shows a dash for missing or invalid dates', () => {
    expect(formatDate(null)).toBe('—')
    expect(formatDate('not-a-date')).toBe('—')
  })
})

it('prettyRule replaces underscores', () => {
  expect(prettyRule('extraction_failed')).toBe('extraction failed')
})
