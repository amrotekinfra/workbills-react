const WIDTH = 1080
const SUMMARY_ENTRY_COUNT = 5
const DETAIL_PAGE_SIZE = 7
const DETAIL_ROW_HEIGHT = 128
const CATEGORY_COLORS = ['#18794e', '#e58a22', '#5b63c7', '#1594a3', '#d34f61', '#8b5e34']
const safeColor = color => /^#[0-9a-f]{6}$/i.test(color || '') ? color : null

const escapeXml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}[character]))

const shorten = (value, limit) => {
  const characters = Array.from(String(value ?? ''))
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : characters.join('')
}

const polarPoint = (cx, cy, radius, angle) => ({
  x: cx + radius * Math.cos(angle),
  y: cy + radius * Math.sin(angle),
})

const pieSlicePath = (cx, cy, radius, start, end) => {
  const from = polarPoint(cx, cy, radius, start)
  const to = polarPoint(cx, cy, radius, end)
  const largeArc = end - start > Math.PI ? 1 : 0
  return `M ${cx} ${cy} L ${from.x} ${from.y} A ${radius} ${radius} 0 ${largeArc} 1 ${to.x} ${to.y} Z`
}

const makeCategories = (entries, labels) => {
  const totals = new Map()
  entries.forEach(entry => {
    const name = entry.category || labels.uncategorized
    const current = totals.get(name) || { name, amount: 0, color: entry.categoryColor }
    current.amount += Number(entry.amount) || 0
    if (!current.color && entry.categoryColor) current.color = entry.categoryColor
    totals.set(name, current)
  })

  const categories = [...totals.values()].sort((a, b) => b.amount - a.amount)
  if (categories.length <= 6) {
    return categories.map((category, index) => ({
      ...category,
      color: safeColor(category.color) || CATEGORY_COLORS[index % CATEGORY_COLORS.length],
    }))
  }

  const visible = categories.slice(0, 5).map((category, index) => ({
    ...category,
    color: safeColor(category.color) || CATEGORY_COLORS[index % CATEGORY_COLORS.length],
  }))
  const other = categories.slice(5).reduce((sum, category) => sum + category.amount, 0)
  visible.push({ name: labels.other, amount: other, color: CATEGORY_COLORS[5] })
  return visible
}

const buildExpenseSummarySvg = (report, detailEntries = null) => {
  const includeEntries = Array.isArray(detailEntries)
  const {
    title,
    companyName,
    dateRange,
    totalLabel,
    totalText,
    breakdownLabel,
    entriesLabel,
    uncategorizedLabel,
    otherLabel,
    formatAmount,
    entries,
  } = report
  const height = includeEntries ? 1140 : 840
  const labels = { uncategorized: uncategorizedLabel, other: otherLabel }
  const categories = makeCategories(entries, labels)
  const categoryTotal = categories.reduce((sum, category) => sum + category.amount, 0)
  const cx = includeEntries ? 260 : 270
  const cy = includeEntries ? 580 : 590
  const radius = includeEntries ? 105 : 125
  let angle = -Math.PI / 2
  const slices = categories.map(category => {
    const fraction = categoryTotal > 0 ? category.amount / categoryTotal : 0
    const nextAngle = angle + fraction * Math.PI * 2
    const path = fraction >= 1
      ? `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${escapeXml(category.color)}"/>`
      : `<path d="${pieSlicePath(cx, cy, radius, angle, nextAngle)}" fill="${escapeXml(category.color)}"/>`
    angle = nextAngle
    return path
  }).join('')

  const legend = categories.map((category, index) => {
    const y = includeEntries ? 730 + index * 34 : 472 + index * 48
    const percent = categoryTotal > 0 ? Math.round(category.amount / categoryTotal * 100) : 0
    const dotX = includeEntries ? 58 : 480
    const labelX = includeEntries ? 76 : 502
    const valueX = includeEntries ? 454 : 1000
    return `<circle cx="${dotX}" cy="${y - 5}" r="${includeEntries ? 7 : 8}" fill="${escapeXml(category.color)}"/>
      <text x="${labelX}" y="${y}" fill="#21352c" font-size="${includeEntries ? 17 : 21}" font-weight="650">${escapeXml(shorten(category.name, includeEntries ? 20 : 32))}</text>
      <text x="${valueX}" y="${y}" text-anchor="end" fill="#43574e" font-size="${includeEntries ? 16 : 20}">${escapeXml(formatAmount(category.amount))} · ${percent}%</text>`
  }).join('')

  const entryRows = includeEntries ? detailEntries.map((entry, index) => {
    const y = 455 + index * 124
    const statusColor = entry.status === 'approved' ? '#18794e'
      : entry.status === 'pending' ? '#b66b00'
        : entry.status === 'rejected' ? '#bf344a' : '#596b63'
    const statusFill = entry.status === 'approved' ? '#e5f4eb'
      : entry.status === 'pending' ? '#fff1d6'
        : entry.status === 'rejected' ? '#ffeaed' : '#edf1ee'
    const details = [entry.category, entry.description].filter(Boolean).join(' · ')
    return `<rect x="500" y="${y}" width="532" height="110" rx="16" fill="#ffffff" stroke="#e1e9e4"/>
      <text x="522" y="${y + 22}" fill="#64766d" font-size="15" font-weight="600">${escapeXml(entry.date)}</text>
      <text x="1008" y="${y + 24}" text-anchor="end" fill="#153c2f" font-size="21" font-weight="750">${escapeXml(entry.amountText)}</text>
      <text x="522" y="${y + 51}" fill="#20362b" font-size="20" font-weight="700">${escapeXml(shorten(entry.person, 36))}</text>
      <text x="522" y="${y + 75}" fill="#64766d" font-size="15">${escapeXml(shorten(details, 54))}</text>
      <rect x="522" y="${y + 82}" width="${Math.min(240, Math.max(100, Array.from(entry.statusLabel || '').length * 11 + 28))}" height="22" rx="11" fill="${statusFill}"/>
      <text x="534" y="${y + 98}" fill="${statusColor}" font-size="13" font-weight="700">${escapeXml(entry.statusLabel)}</text>`
  }).join('') : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">
    <rect width="${WIDTH}" height="${height}" fill="#f3f7f4"/>
    <path d="M0 0H1080V260H0Z" fill="#153c2f"/>
    <circle cx="1000" cy="24" r="220" fill="#ffffff" opacity=".045"/>
    <path d="M0 246H1080V260H0Z" fill="#66b38a"/>
    <text x="52" y="65" fill="#b9ddc9" font-size="19" font-weight="700" letter-spacing="2">${escapeXml(title)}</text>
    <text x="52" y="122" fill="#ffffff" font-size="38" font-weight="750">${escapeXml(shorten(companyName, 42))}</text>
    <text x="52" y="165" fill="#d4e7dc" font-size="21">${escapeXml(dateRange)}</text>
    <rect x="48" y="202" width="984" height="152" rx="22" fill="#ffffff"/>
    <text x="82" y="248" fill="#687a71" font-size="18" font-weight="700" letter-spacing="1">${escapeXml(totalLabel)}</text>
    <text x="82" y="318" fill="#153c2f" font-size="54" font-weight="800">${escapeXml(totalText)}</text>
    <text x="52" y="415" fill="#20362b" font-size="27" font-weight="750">${escapeXml(breakdownLabel)}</text>
    <circle cx="${cx}" cy="${cy}" r="${radius + 2}" fill="#ffffff"/>
    ${slices || `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="#dfe8e2"/>`}
    <circle cx="${cx}" cy="${cy}" r="70" fill="#ffffff"/>
    <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#153c2f" font-size="21" font-weight="750">${entries.length}</text>
    <text x="${cx}" y="${cy + 26}" text-anchor="middle" fill="#687a71" font-size="15">${escapeXml(entriesLabel)}</text>
    ${legend}
    ${includeEntries ? `<text x="500" y="415" fill="#20362b" font-size="27" font-weight="750">${escapeXml(entriesLabel)}</text>${entryRows}` : ''}
    <text x="52" y="${height - 28}" fill="#809087" font-size="15">WorkBills</text>
  </svg>`
}

const buildExpenseDetailSvg = (report, entries, pageNumber, pageCount) => {
  const rowStart = 250
  const height = rowStart + entries.length * DETAIL_ROW_HEIGHT + 68
  const rows = entries.map((entry, index) => {
    const y = rowStart + index * DETAIL_ROW_HEIGHT
    const statusColor = entry.status === 'approved' ? '#18794e'
      : entry.status === 'pending' ? '#b66b00'
        : entry.status === 'rejected' ? '#bf344a' : '#596b63'
    const statusFill = entry.status === 'approved' ? '#e5f4eb'
      : entry.status === 'pending' ? '#fff1d6'
        : entry.status === 'rejected' ? '#ffeaed' : '#edf1ee'
    const details = [entry.category, entry.description].filter(Boolean).join(' · ')
    return `<rect x="48" y="${y}" width="984" height="110" rx="16" fill="#ffffff" stroke="#e1e9e4"/>
      <text x="78" y="${y + 22}" fill="#64766d" font-size="16" font-weight="600">${escapeXml(entry.date)}</text>
      <text x="1000" y="${y + 24}" text-anchor="end" fill="#153c2f" font-size="22" font-weight="750">${escapeXml(entry.amountText)}</text>
      <text x="78" y="${y + 51}" fill="#20362b" font-size="22" font-weight="700">${escapeXml(shorten(entry.person, 52))}</text>
      <text x="78" y="${y + 76}" fill="#64766d" font-size="16">${escapeXml(shorten(details, 82))}</text>
      <rect x="78" y="${y + 82}" width="${Math.min(260, Math.max(108, Array.from(entry.statusLabel || '').length * 12 + 30))}" height="22" rx="11" fill="${statusFill}"/>
      <text x="92" y="${y + 98}" fill="${statusColor}" font-size="14" font-weight="700">${escapeXml(entry.statusLabel)}</text>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">
    <rect width="${WIDTH}" height="${height}" fill="#f3f7f4"/>
    <path d="M0 0H1080V190H0Z" fill="#153c2f"/>
    <circle cx="1000" cy="24" r="220" fill="#ffffff" opacity=".045"/>
    <path d="M0 176H1080V190H0Z" fill="#66b38a"/>
    <text x="52" y="50" fill="#b9ddc9" font-size="17" font-weight="700" letter-spacing="2">${escapeXml(report.weeklyTitle || report.title)}</text>
    <text x="52" y="98" fill="#ffffff" font-size="31" font-weight="750">${escapeXml(shorten(report.companyName, 42))}</text>
    <text x="52" y="137" fill="#d4e7dc" font-size="19">${escapeXml(report.dateRange)}</text>
    <text x="1028" y="50" text-anchor="end" fill="#ffffff" font-size="20" font-weight="700">${pageNumber} / ${pageCount}</text>
    <text x="52" y="230" fill="#20362b" font-size="25" font-weight="750">${escapeXml(report.entriesLabel)}</text>
    ${rows}
    <text x="52" y="${height - 26}" fill="#809087" font-size="15">WorkBills</text>
  </svg>`
}

export const buildExpenseReportSvgs = report => {
  const baseFilename = report.filename.replace(/\.png$/i, '')
  const weeklyGroups = new Map()
  report.entries.forEach(entry => {
    const weekKey = entry.weekKey || 'unknown'
    if (!weeklyGroups.has(weekKey)) {
      weeklyGroups.set(weekKey, {
        key: weekKey,
        label: entry.weekLabel || report.dateRange,
        entries: [],
      })
    }
    weeklyGroups.get(weekKey).entries.push(entry)
  })

  const pages = []
  if (weeklyGroups.size > 1) {
    pages.push({
      filename: `${baseFilename}-consolidated-summary.png`,
      svg: buildExpenseSummarySvg({
        ...report,
        title: report.consolidatedTitle || report.title,
      }),
    })
  }

  weeklyGroups.forEach(week => {
    const visibleEntries = week.entries.slice(0, SUMMARY_ENTRY_COUNT)
    const remainingEntries = week.entries.slice(SUMMARY_ENTRY_COUNT)
    const detailPageCount = Math.ceil(remainingEntries.length / DETAIL_PAGE_SIZE)
    const weekTitle = weeklyGroups.size === 1
      ? report.consolidatedTitle || report.title
      : report.weeklyTitle || report.title
    const weeklyReport = {
      ...report,
      title: weekTitle,
      dateRange: week.label,
      totalText: report.formatAmount(
        week.entries.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0)
      ),
      entries: week.entries,
    }
    const weekFilename = `${baseFilename}-week-${week.key}`
    pages.push({
      filename: `${weekFilename}-overview.png`,
      svg: buildExpenseSummarySvg(weeklyReport, visibleEntries),
    })

    for (let pageIndex = 0; pageIndex < detailPageCount; pageIndex += 1) {
      const start = pageIndex * DETAIL_PAGE_SIZE
      pages.push({
        filename: `${weekFilename}-details-${String(pageIndex + 1).padStart(2, '0')}.png`,
        svg: buildExpenseDetailSvg(
          weeklyReport,
          remainingEntries.slice(start, start + DETAIL_PAGE_SIZE),
          pageIndex + 2,
          detailPageCount + 1
        ),
      })
    }
  })
  return pages
}

const svgToPng = async svg => {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    throw new Error('Image sharing is not available in this browser.')
  }
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = () => reject(new Error('Could not render the expense report image.'))
      image.src = svgUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not prepare the expense report image.')
    context.drawImage(image, 0, 0)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Could not create the expense report image.')
    return blob
  } finally {
    URL.revokeObjectURL(svgUrl)
  }
}

const downloadImage = (blob, filename) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const shareExpenseReportImage = async report => {
  const pages = buildExpenseReportSvgs(report)
  const images = []
  for (const page of pages) {
    images.push({ filename: page.filename, blob: await svgToPng(page.svg) })
  }
  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const files = images.map(({ filename, blob }) => new File([blob], filename, { type: 'image/png' }))
    try {
      if (!navigator.canShare || navigator.canShare({ files })) {
        await navigator.share({ title: report.title, files })
        return 'shared'
      }
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled'
    }
  }
  images.forEach(({ filename, blob }) => downloadImage(blob, filename))
  return 'downloaded'
}
