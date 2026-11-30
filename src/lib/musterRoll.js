const toDayStart = iso => {
  const [y, m, d] = String(iso || '').split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

const dmyToDate = dmy => {
  const [d, m, y] = String(dmy || '').split('/').map(Number)
  if (!d || !m || !y) return null
  return new Date(y, m - 1, d)
}

export const getLast7DaysRange = (todayIso) => {
  const end = toDayStart(todayIso) || new Date()
  end.setHours(0, 0, 0, 0)
  const start = new Date(end)
  start.setDate(end.getDate() - 6)
  const iso = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
  return { fromISO: iso(start), toISO: iso(end) }
}

export const calculateWorkerMuster = ({
  workerName,
  attendance = {},
  dailyRate = 0,
  entries = [],
  fromISO,
  toISO,
}) => {
  const start = toDayStart(fromISO)
  const end = toDayStart(toISO)
  const rate = Math.max(0, Number(dailyRate) || 0)

  let presentDays = 0
  let halfDays = 0
  let absentDays = 0

  Object.entries(attendance || {}).forEach(([dayIso, dayMap]) => {
    const dt = toDayStart(dayIso)
    if (!dt || (start && dt < start) || (end && dt > end)) return
    const status = dayMap?.[workerName]
    if (status === 'present') presentDays += 1
    else if (status === 'half') halfDays += 1
    else if (status === 'absent') absentDays += 1
  })

  const effectiveDays = presentDays + halfDays * 0.5
  const earned = effectiveDays * rate

  let wagesPaid = 0
  let advances = 0
  entries.forEach(entry => {
    if (entry.status === 'rejected') return
    if (String(entry.person || '').trim() !== String(workerName || '').trim()) return
    const dt = dmyToDate(entry.date)
    if (!dt || (start && dt < start) || (end && dt > end)) return
    const amt = Number(entry.amount) || 0
    if (entry.category === 'Advance / Hand Loan') advances += amt
    else if (entry.category === 'Labour & Wages') wagesPaid += amt
  })

  const netPayable = Math.max(0, earned - wagesPaid - advances)
  return {
    presentDays,
    halfDays,
    absentDays,
    effectiveDays,
    rate,
    earned,
    wagesPaid,
    advances,
    netPayable,
  }
}

export const formatWorkerSlipWhatsApp = ({
  companyName,
  workerName,
  sym = '₹',
  fromISO,
  toISO,
  muster,
}) => {
  const money = n => `${sym}${Math.round(n || 0).toLocaleString('en-IN')}`
  return [
    `*${companyName || 'WorkBills'} — Weekly Wage Slip*`,
    `Worker: *${workerName}*`,
    `Period: ${fromISO} to ${toISO}`,
    `Days: ${muster.effectiveDays} (Full: ${muster.presentDays}, Half: ${muster.halfDays}) @ ${money(muster.rate)}/day`,
    `Earned: ${money(muster.earned)}`,
    `Wages Paid: ${money(muster.wagesPaid)}`,
    `Advances: ${money(muster.advances)}`,
    `*Net Payable: ${money(muster.netPayable)}*`,
  ].join('\n')
}
