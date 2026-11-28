/**
 * Money — Premium financial number display component
 *
 * Uses system fonts (-apple-system / Roboto) with tabular-nums for crisp,
 * bank-grade rendering. Separates the currency symbol (dimmer, smaller) from
 * the numeric value (bold, full opacity) — the same trick Stripe/Razorpay use.
 *
 * Usage:
 *   <Money amount={66450} sym="₹" size="hero" />
 *   <Money amount={e.amount} sym={sym} size="md" className={s.myClass} />
 *
 * Sizes: hero | xl | lg | md | sm | xs
 */

import m from './Money.module.css'
import { useI18n } from '../hooks/useI18n'

export default function Money({ amount, sym = '₹', size = 'md', className = '', style }) {
  const { formatNumber } = useI18n()
  const rounded = Math.round(amount || 0)
  const str     = formatNumber(rounded)
  return (
    <span className={`${m.money} ${m['sz_' + size]} ${className}`} style={style}>
      <span className={m.sym}>{sym}</span>
      <span className={m.num}>{str}</span>
    </span>
  )
}
