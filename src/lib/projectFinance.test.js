import {
  calculateProjectPartnerFinance,
  calculateProjectRetention,
  calculateProjectStages,
  equalPartnerShares,
  isValidPartnerShares,
  resolvePartnerShares,
} from './projectFinance'

describe('project partner finance', () => {
  test('uses an exact equal split and calculates 50/50 settlement and profit shares', () => {
    const partnerCodes = ['S', 'R']
    const finance = calculateProjectPartnerFinance({
      projectId: 'site-1',
      partnerCodes,
      partnerShares: equalPartnerShares(partnerCodes),
      entries: [
        { project_id: 'site-1', partner: 'S', amount: 1000, status: 'approved', category: 'Materials' },
      ],
      incomes: [{ project_id: 'site-1', amount: 2000 }],
    })

    expect(finance.partners.map(partner => partner.share)).toEqual([50, 50])
    expect(finance.settlement).toEqual({ even: false, from: 'R', to: 'S', amount: 500 })
    expect(finance.partners.map(partner => partner.profitShare)).toEqual([500, 500])
  })

  test('applies project-specific ratios to costs and profit', () => {
    const finance = calculateProjectPartnerFinance({
      projectId: 'site-2',
      partnerCodes: ['S', 'R'],
      partnerShares: { S: 60, R: 40 },
      entries: [
        { project_id: 'site-2', partner: 'S', amount: 700, status: 'approved', category: 'Materials' },
        { project_id: 'site-2', partner: 'R', amount: 100, status: 'approved', category: 'Labour' },
        { project_id: 'site-2', partner: 'R', amount: 200, status: 'approved', category: 'Advance / Hand Loan' },
        { project_id: 'other', partner: 'S', amount: 5000, status: 'approved', category: 'Materials' },
      ],
      incomes: [{ project_id: 'site-2', amount: 2000 }],
    })

    expect(finance.partners.map(partner => partner.allocatedCost)).toEqual([600, 400])
    expect(finance.settlement).toEqual({ even: false, from: 'R', to: 'S', amount: 100 })
    expect(finance.partners.map(partner => partner.profitShare)).toEqual([720, 480])
  })

  test('does not report a transfer when project costs lack partner attribution', () => {
    const finance = calculateProjectPartnerFinance({
      projectId: 'site-3',
      partnerCodes: ['S', 'R'],
      partnerShares: { S: 50, R: 50 },
      entries: [
        { project_id: 'site-3', partner: null, amount: 100, status: 'approved', category: 'Materials' },
      ],
      incomes: [],
    })

    expect(finance.unattributedCosts).toBe(100)
    expect(finance.settlement).toBeNull()
  })

  test('falls back to equal shares when saved percentages do not total 100', () => {
    expect(resolvePartnerShares({ S: 60, R: 30 }, ['S', 'R'])).toEqual({ S: 50, R: 50 })
    expect(isValidPartnerShares({ S: 60, R: 40 }, ['S', 'R'])).toBe(true)
    expect(isValidPartnerShares({ S: 60, R: 30 }, ['S', 'R'])).toBe(false)
  })

  test('handles equal allocations with fractional partner counts', () => {
    const shares = equalPartnerShares(['S', 'R', 'P3'])
    expect(shares).toEqual({ S: 33.33, R: 33.33, P3: 33.34 })
    expect(isValidPartnerShares(shares, ['S', 'R', 'P3'])).toBe(true)
  })

  test('tracks stage-wise BOQ budgets and flags overspend', () => {
    const stages = calculateProjectStages(
      [
        { project_id: 'p1', stage: 'Foundation', amount: 45000, status: 'approved' },
        { project_id: 'p1', stage: 'Foundation', amount: 10000, status: 'pending' },
        { project_id: 'p1', stage: 'Structure', amount: 15000, status: 'rejected' },
        { project_id: 'p2', stage: 'Foundation', amount: 90000, status: 'approved' },
      ],
      {
        id: 'p1',
        stage_budgets: { Foundation: 50000, Structure: 80000 },
      },
    )

    expect(stages).toEqual([
      { stage: 'Foundation', budget: 50000, spent: 55000, pct: 100, over: true },
      { stage: 'Structure', budget: 80000, spent: 0, pct: 0, over: false },
    ])
  })

  test('calculates client retention held and outstanding release', () => {
    const retention = calculateProjectRetention(
      [
        { project_id: 'p1', amount: 100000 },
        { project_id: 'p1', amount: 50000 },
        { project_id: 'p2', amount: 99999 },
      ],
      {
        id: 'p1',
        retention_pct: 5,
        retention_released: 2500,
      },
    )

    expect(retention).toEqual({
      retentionPct: 5,
      billed: 150000,
      heldTotal: 7500,
      released: 2500,
      outstanding: 5000,
    })
  })
})
