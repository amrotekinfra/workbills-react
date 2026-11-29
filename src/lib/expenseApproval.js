export const DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT = 30000

export const getExpenseApprovalState = (role, amount, configuredLimit) => {
  if (role !== 'employee') return { status: 'approved', approval_required: false }

  const parsedLimit = Number(configuredLimit ?? DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT)
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0
    ? parsedLimit
    : DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT
  const parsedAmount = Number(amount)
  const autoApproved = Number.isFinite(parsedAmount)
    && parsedAmount >= 0
    && parsedAmount <= limit

  return {
    status: autoApproved ? 'approved' : 'pending',
    approval_required: !autoApproved,
  }
}
