import { getExpenseApprovalState, isApprovedExpenseProtectedEdit } from './expenseApproval'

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

describe('isApprovedExpenseProtectedEdit', () => {
  const approvedWithPhoto = {
    id: 'exp-1',
    status: 'approved',
    amount: 5000,
    photoUrl: 'https://example.com/receipt.jpg',
  }

  test('does not require approval for pending or rejected entries', () => {
    expect(isApprovedExpenseProtectedEdit(
      { id: 'exp-p', status: 'pending', amount: 5000, photoUrl: 'https://example.com/r.jpg' },
      { amount: 9000, photoUrl: '' }
    )).toBe(false)
  })

  test('does not require approval when keeping price and existing screenshot or adding a screenshot', () => {
    expect(isApprovedExpenseProtectedEdit(approvedWithPhoto, {
      amount: 5000,
      photoUrl: 'https://example.com/receipt.jpg',
    })).toBe(false)

    expect(isApprovedExpenseProtectedEdit(
      { id: 'exp-2', status: 'approved', amount: 5000, photoUrl: null },
      { amount: 5000, photoUrl: '', hasNewPhoto: true }
    )).toBe(false)

    expect(isApprovedExpenseProtectedEdit(approvedWithPhoto, {
      amount: 5000,
      photoUrl: '',
      hasNewPhoto: true,
    })).toBe(false)
  })

  test('requires approval when updating price or deleting an existing screenshot', () => {
    expect(isApprovedExpenseProtectedEdit(approvedWithPhoto, {
      amount: 5500,
      photoUrl: 'https://example.com/receipt.jpg',
    })).toBe(true)

    expect(isApprovedExpenseProtectedEdit(approvedWithPhoto, {
      amount: 5000,
      photoUrl: '',
      hasNewPhoto: false,
    })).toBe(true)
  })
})
