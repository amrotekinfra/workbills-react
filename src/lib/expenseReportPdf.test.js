import { buildExpenseReportPages, buildExpenseReportPdfBytes } from './expenseReportPdf'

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
    filename: 'expense-report.pdf',
    entries: entries.map(entry => ({
      weekKey: '2026-11-30',
      weekLabel: '30 Nov – 6 Dec 2026',
      ...entry,
    })),
  }
}

describe('buildExpenseReportPages', () => {
  test('fits the category chart and readable individual entries into one weekly page', () => {
    const pages = buildExpenseReportPages(createReport([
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

    expect(pages).toHaveLength(1)
    expect(pages[0].filename).toBe('expense-report-week-2026-11-30-overview.svg')
    expect(pages[0].svg).toContain('Consolidated expense report')
    expect(pages[0].svg).toContain('Expenses by category')
    expect(pages[0].svg).toContain('₹700')
    expect(pages[0].svg).toContain('Cement &lt;Depot&gt;')
    expect(pages[0].svg).toContain('Cement &amp; sand')
    expect(pages[0].svg).toContain('Pending')
    expect(pages[0].svg).toContain('30 Nov – 6 Dec 2026')
  })

  test('shows five entries with the pie and moves only overflow to a continuation page', () => {
    const entries = Array.from({ length: 12 }, (_, index) => ({
      amount: index + 1,
      amountText: `₹${index + 1}`,
      statusLabel: 'Approved',
      person: `Entry ${index + 1}`,
    }))
    const pages = buildExpenseReportPages(createReport(entries))
    const detailPages = pages.slice(1)

    expect(pages).toHaveLength(2)
    expect(pages[0].svg.match(/<rect x="500" y="\d+" width="532" height="110"/g)).toHaveLength(5)
    expect(detailPages.map(page => page.svg.match(/<rect x="48" y="\d+" width="984" height="110"/g)?.length))
      .toEqual([7])
    entries.forEach(entry => {
      expect(pages.filter(page => page.svg.includes(`>${entry.person}</text>`))).toHaveLength(1)
    })
    expect(detailPages[0].svg).toContain('2 / 2')
  })

  test('creates a consolidated report and a separate overview for each calendar week', () => {
    const pages = buildExpenseReportPages(createReport([
      { person: 'Week one', amount: 125, amountText: '₹125' },
      {
        person: 'Week two',
        amount: 375,
        amountText: '₹375',
        weekKey: '2026-12-07',
        weekLabel: '7–13 Dec 2026',
      },
    ]))

    expect(pages).toHaveLength(3)
    expect(pages[0].filename).toContain('consolidated-summary')
    expect(pages[0].svg).toContain('Consolidated expense report')
    expect(pages[0].svg).toContain('₹500')
    expect(pages[1].filename).toContain('week-2026-11-30-overview')
    expect(pages[1].svg).toContain('30 Nov – 6 Dec 2026')
    expect(pages[1].svg).toContain('₹125')
    expect(pages[1].svg).toContain('Week one')
    expect(pages[2].filename).toContain('week-2026-12-07-overview')
    expect(pages[2].svg).toContain('7–13 Dec 2026')
    expect(pages[2].svg).toContain('₹375')
  })
})

describe('buildExpenseReportPdfBytes', () => {
  test('creates a valid multipage PDF with byte-correct cross-reference offsets', () => {
    const pdfBytes = buildExpenseReportPdfBytes([
      { width: 1080, height: 840, jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) },
      { width: 1080, height: 1140, jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) },
    ])
    const pdf = String.fromCharCode(...pdfBytes)
    const crossReferenceOffset = Number(pdf.match(/startxref\n(\d+)\n%%EOF$/)[1])

    expect(pdf.startsWith('%PDF-1.4')).toBe(true)
    expect(pdf).toContain('/Count 2')
    expect(pdf).toContain('/Filter /DCTDecode')
    expect(pdf).toContain('/MediaBox [0 0 612 476.000]')
    expect(pdf.slice(crossReferenceOffset)).toMatch(/^xref\n0 9\n/)
    expect(pdf.lastIndexOf('xref\n0 ')).toBe(crossReferenceOffset)
  })

  test('rejects empty PDF reports', () => {
    expect(() => buildExpenseReportPdfBytes([])).toThrow('A PDF report needs at least one page.')
  })
})
