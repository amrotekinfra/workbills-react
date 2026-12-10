import { buildExpenseReportSvg } from './expenseReportImage'

const createReport = entries => ({
  title: 'My expense report',
  companyName: 'Build & Co',
  dateRange: '1–7 Dec 2026',
  totalLabel: 'Total expenses',
  totalText: '₹1,000',
  breakdownLabel: 'Expenses by category',
  entriesLabel: 'Individual expenses',
  uncategorizedLabel: 'Uncategorized',
  otherLabel: 'Other',
  formatAmount: amount => `₹${amount}`,
  entries,
})

describe('buildExpenseReportSvg', () => {
  test('renders a category pie chart, summary, and individual entries safely', () => {
    const svg = buildExpenseReportSvg(createReport([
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

    expect(svg).toContain('<svg')
    expect(svg).toContain('Expenses by category')
    expect(svg).toContain('Individual expenses')
    expect(svg).toContain('Cement &lt;Depot&gt;')
    expect(svg).toContain('Cement &amp; sand')
    expect(svg).toContain('₹700')
    expect(svg).toContain('Pending')
    expect(svg).toContain('fill="#18794e"')
  })

  test('rejects reports too tall to share as one image', () => {
    const entries = Array.from({ length: 121 }, (_, index) => ({
      amount: 1,
      amountText: '₹1',
      statusLabel: 'Approved',
      person: `Entry ${index}`,
    }))

    expect(() => buildExpenseReportSvg(createReport(entries))).toThrow(
      'This report is too long for one image. Filter your entries and try again.'
    )
  })
})
