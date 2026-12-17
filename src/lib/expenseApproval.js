export const DEFAULT_EMPLOYEE_AUTO_APPROVAL_LIMIT = 30000

export const getExpenseApprovalState = (role, amount, configuredLimit) => {
  if (role === 'owner' || role === 'partner') {
    return { status: 'pending', approval_required: true }
  }
  if (role !== 'employee') return { status: 'pending', approval_required: true }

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

export const isApprovedExpenseProtectedEdit = (
  editingEntry,
  { amount, photoUrl, hasNewPhoto = false } = {}
) => {
  if (!editingEntry || editingEntry.status !== 'approved') return false

  const prevAmount = Number(editingEntry.amount)
  const nextAmount = Number(amount)
  const amountChanged = !Number.isFinite(prevAmount)
    || !Number.isFinite(nextAmount)
    || nextAmount <= 0
    || nextAmount !== prevAmount

  const hadPhoto = Boolean(String(editingEntry.photoUrl || '').trim())
  const hasNextPhoto = Boolean(hasNewPhoto || String(photoUrl || '').trim())
  const photoDeleted = hadPhoto && !hasNextPhoto

  return amountChanged || photoDeleted
}
