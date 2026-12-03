import { getExpenseApprovalState } from './expenseApproval'

describe('employee expense approval threshold', () => {
  test.each([
    [30000, 'approved', false],
    [30000.01, 'pending', true],
    [0, 'approved', false],
    [-1, 'pending', true],
  ])('uses the threshold boundary for amount %s', (amount, status, approvalRequired) => {
    expect(getExpenseApprovalState('employee', amount, 30000)).toEqual({
      status,
      approval_required: approvalRequired,
    })
  })

  test('uses the default threshold when no company setting is available', () => {
    expect(getExpenseApprovalState('employee', 30000)).toEqual({
      status: 'approved',
      approval_required: false,
    })
    expect(getExpenseApprovalState('employee', 30001)).toEqual({
      status: 'pending',
      approval_required: true,
    })
  })

  test.each(['owner', 'partner'])('requires a different approver for %s expenses', role => {
    expect(getExpenseApprovalState(role, 50000, 30000)).toEqual({
      status: 'pending',
      approval_required: true,
    })
  })

  test('does not auto-approve expenses for unknown roles', () => {
    expect(getExpenseApprovalState('unknown', 50000, 30000)).toEqual({
      status: 'pending',
      approval_required: true,
    })
  })
})
