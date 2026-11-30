export const equalPartnerShares = partnerCodes => {
  if (!partnerCodes.length) return {}
  const standardShare = Math.floor((100 / partnerCodes.length) * 100) / 100
  const shares = {}
  partnerCodes.forEach((code, index) => {
    shares[code] = index === partnerCodes.length - 1
      ? Math.round((100 - standardShare * index) * 100) / 100
      : standardShare
  })
  return shares
}

export const isValidPartnerShares = (shares, partnerCodes) => {
  if (!partnerCodes.length) return true
  const values = partnerCodes.map(code => shares?.[code])
  if (values.some(value => value === '' || value === null || value === undefined)) return false
  const percentages = values.map(Number)
  return percentages.every(value => Number.isFinite(value) && value >= 0 && value <= 100) &&
    Math.abs(percentages.reduce((total, value) => total + value, 0) - 100) <= 0.01
}

export const resolvePartnerShares = (storedShares, partnerCodes) => {
  const shares = Object.fromEntries(partnerCodes.map(code => [code, storedShares?.[code]]))
  if (!isValidPartnerShares(shares, partnerCodes)) return equalPartnerShares(partnerCodes)
  return Object.fromEntries(partnerCodes.map(code => [code, Number(shares[code])]))
}

export const calculateProjectPartnerFinance = ({
  projectId,
  entries,
  incomes,
  partnerCodes,
  partnerShares,
}) => {
  const belongsToProject = row => String(row.project_id || '') === String(projectId)
  const approvedExpenses = entries.filter(row =>
    belongsToProject(row) && (!row.status || row.status === 'approved')
  )
  const profitExpenses = entries.filter(row =>
    belongsToProject(row) &&
    row.status !== 'rejected' &&
    row.category !== 'Advance / Hand Loan'
  )
  const projectIncome = incomes.filter(belongsToProject)
  const costTotal = approvedExpenses.reduce((total, row) => total + (Number(row.amount) || 0), 0)
  const profitCostTotal = profitExpenses.reduce((total, row) => total + (Number(row.amount) || 0), 0)
  const incomeTotal = projectIncome.reduce((total, row) => total + (Number(row.amount) || 0), 0)
  const shares = resolvePartnerShares(partnerShares, partnerCodes)
  const partnerTotals = Object.fromEntries(partnerCodes.map(code => [code, 0]))

  approvedExpenses.forEach(row => {
    if (Object.prototype.hasOwnProperty.call(partnerTotals, row.partner)) {
      partnerTotals[row.partner] += Number(row.amount) || 0
    }
  })

  const unattributedCosts = approvedExpenses.reduce((total, row) =>
    Object.prototype.hasOwnProperty.call(partnerTotals, row.partner)
      ? total
      : total + (Number(row.amount) || 0), 0
  )
  const partners = partnerCodes.map(code => {
    const share = shares[code]
    const paid = partnerTotals[code]
    return {
      code,
      share,
      paid,
      allocatedCost: costTotal * share / 100,
      costBalance: paid - costTotal * share / 100,
      profitShare: (incomeTotal - profitCostTotal) * share / 100,
    }
  })

  let settlement = null
  if (partnerCodes.length === 2 && unattributedCosts < 0.01) {
    const [first, second] = partners
    const balance = first.costBalance
    settlement = Math.abs(balance) < 0.01
      ? { even: true }
      : balance > 0
        ? { even: false, from: second.code, to: first.code, amount: balance }
        : { even: false, from: first.code, to: second.code, amount: Math.abs(balance) }
  }

  return {
    costTotal,
    incomeTotal,
    profitCostTotal,
    netProfit: incomeTotal - profitCostTotal,
    unattributedCosts,
    partners,
    settlement,
  }
}

export const DEFAULT_PROJECT_STAGES = [
  'Foundation',
  'Structure',
  'Masonry & Plaster',
  'Electrical & Plumbing',
  'Finishing',
]

export const calculateProjectStages = (entries = [], project = {}) => {
  const stageBudgets = project?.stage_budgets && typeof project.stage_budgets === 'object'
    ? project.stage_budgets
    : {}
  const spentByStage = {}

  entries.forEach(entry => {
    if (String(entry.project_id || '') !== String(project?.id || '')) return
    if (entry.status === 'rejected') return
    const stageName = entry.stage?.trim()
    if (!stageName) return
    spentByStage[stageName] = (spentByStage[stageName] || 0) + (Number(entry.amount) || 0)
  })

  const stageNames = Array.from(new Set([
    ...Object.keys(stageBudgets),
    ...Object.keys(spentByStage),
  ]))

  return stageNames.map(stage => {
    const budget = Number(stageBudgets[stage]) || 0
    const spent = spentByStage[stage] || 0
    return {
      stage,
      budget,
      spent,
      pct: budget > 0 ? Math.min(100, (spent / budget) * 100) : 0,
      over: budget > 0 && spent > budget,
    }
  })
}

export const calculateProjectRetention = (incomes = [], project = {}) => {
  const retentionPct = Math.max(0, Math.min(100, Number(project?.retention_pct) || 0))
  const released = Math.max(0, Number(project?.retention_released) || 0)
  const billed = incomes
    .filter(row => String(row.project_id || '') === String(project?.id || ''))
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  const heldTotal = (billed * retentionPct) / 100
  const outstanding = Math.max(0, heldTotal - released)
  return {
    retentionPct,
    billed,
    heldTotal,
    released,
    outstanding,
  }
}
