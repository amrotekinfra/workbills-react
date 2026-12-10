import { buildExpenseReportSvgs } from './expenseReportImage'

const createReport = entries => {
  const formatAmount = amount => `₹${amount}`
  return {
    title: 'My expense report',
    consolidatedTitle: 'Consolidated expense report',
    weeklyTitle: 'Weekly expense report',
    companyName: 'Build & Co',
    dateRange: '1–13 Dec 2026',
    totalLabel: 'Total expenses',
    totalText: formatAmount(entries.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0)),
    breakdownLabel: 'Expenses by category',
    entriesLabel: 'Individual expenses',
    uncategorizedLabel: 'Uncategorized',
    otherLabel: 'Other',
    formatAmount,
    filename: 'expense-report.png',
    entries: entries.map(entry => ({
      weekKey: '2026-11-30',
      weekLabel: '30 Nov – 6 Dec 2026',
      ...entry,
    })),
  }
}

describe('buildExpenseReportSvgs', () => {
  test('splits the category summary and readable individual entries into separate images', () => {
    const pages = buildExpenseReportSvgs(createReport([
      {
        date: '3 Dec 2026',
        person: 'Cement <Depot>',
        description: 'Cement & sand',
        category: 'Materials',
        categoryColor: '#18794e',
        amount: 700,
        amountText: '₹700',
        status: 'approved',
        statusLabel: 'Approved',
      },
      {
        date: '4 Dec 2026',
        person: 'Local transport',
        description: 'Site delivery',
        category: 'Travel',
        categoryColor: '#e58a22',
        amount: 300,
        amountText: '₹300',
        status: 'pending',
        statusLabel: 'Pending',
      },
    ]))

    expect(pages).toHaveLength(2)
    expect(pages[0].filename).toBe('expense-report-week-2026-11-30-summary.png')
    expect(pages[0].svg).toContain('Consolidated expense report')
    expect(pages[0].svg).toContain('Expenses by category')
    expect(pages[0].svg).toContain('₹700')
    expect(pages[0].svg).not.toContain('Cement &lt;Depot&gt;')
    expect(pages[0].svg).toContain('30 Nov – 6 Dec 2026')
    expect(pages[1].filename).toBe('expense-report-week-2026-11-30-details-01.png')
    expect(pages[1].svg).toContain('Cement &lt;Depot&gt;')
    expect(pages[1].svg).toContain('Cement &amp; sand')
    expect(pages[1].svg).toContain('Pending')
    expect(pages[1].svg).toContain('1 / 1')
  })

  test('keeps entry pages short and includes every expense exactly once', () => {
    const entries = Array.from({ length: 12 }, (_, index) => ({
      amount: index + 1,
      amountText: `₹${index + 1}`,
      statusLabel: 'Approved',
      person: `Entry ${index + 1}`,
    }))
    const pages = buildExpenseReportSvgs(createReport(entries))
    const detailPages = pages.slice(1)

    expect(pages).toHaveLength(4)
    expect(detailPages.map(page => page.svg.match(/<rect x="48" y="\d+" width="984" height="170"/g)?.length))
      .toEqual([5, 5, 2])
    entries.forEach(entry => {
      expect(detailPages.filter(page => page.svg.includes(`>${entry.person}</text>`))).toHaveLength(1)
    })
    expect(detailPages[2].svg).toContain('3 / 3')
  })

  test('creates a separate weekly total and chart for each calendar week', () => {
    const pages = buildExpenseReportSvgs(createReport([
      { person: 'Week one', amount: 125, amountText: '₹125' },
      {
        person: 'Week two',
        amount: 375,
        amountText: '₹375',
        weekKey: '2026-12-07',
        weekLabel: '7–13 Dec 2026',
      },
    ]))

    expect(pages).toHaveLength(5)
    expect(pages[0].filename).toContain('consolidated-summary')
    expect(pages[0].svg).toContain('Consolidated expense report')
    expect(pages[0].svg).toContain('₹500')
    expect(pages[1].filename).toContain('week-2026-11-30-summary')
    expect(pages[1].svg).toContain('30 Nov – 6 Dec 2026')
    expect(pages[1].svg).toContain('₹125')
    expect(pages[3].filename).toContain('week-2026-12-07-summary')
    expect(pages[3].svg).toContain('7–13 Dec 2026')
    expect(pages[3].svg).toContain('₹375')
  })
})
