import {
  calculateWorkerMuster,
  formatWorkerSlipWhatsApp,
  getLast7DaysRange,
} from './musterRoll'

describe('musterRoll', () => {
  test('computes 7-day range ending on given ISO date', () => {
    expect(getLast7DaysRange('2026-06-15')).toEqual({
      fromISO: '2026-06-09',
      toISO: '2026-06-15',
    })
  })

  test('calculates full/half days, advances, wages paid, and net payable', () => {
    const muster = calculateWorkerMuster({
      workerName: 'Raju',
      dailyRate: 600,
      fromISO: '2026-06-09',
      toISO: '2026-06-15',
      attendance: {
        '2026-06-09': { Raju: 'present' },
        '2026-06-10': { Raju: 'present' },
        '2026-06-11': { Raju: 'half' },
        '2026-06-12': { Raju: 'absent' },
        '2026-06-01': { Raju: 'present' }, // out of range
      },
      entries: [
        { person: 'Raju', date: '10/06/2026', amount: 300, category: 'Advance / Hand Loan', status: 'approved' },
        { person: 'Raju', date: '12/06/2026', amount: 500, category: 'Labour & Wages', status: 'approved' },
        { person: 'Raju', date: '13/06/2026', amount: 900, category: 'Labour & Wages', status: 'rejected' },
      ],
    })

    expect(muster).toEqual({
      presentDays: 2,
      halfDays: 1,
      absentDays: 1,
      effectiveDays: 2.5,
      rate: 600,
      earned: 1500,
      wagesPaid: 500,
      advances: 300,
      netPayable: 700,
    })

    const slip = formatWorkerSlipWhatsApp({
      companyName: 'Apex Build',
      workerName: 'Raju',
      fromISO: '2026-06-09',
      toISO: '2026-06-15',
      muster,
    })
    expect(slip).toContain('Apex Build')
    expect(slip).toContain('Raju')
    expect(slip).toContain('Net Payable: ₹700')
  })
})
