import { supabase, SYS_CATS } from './supabase'
import { withApiError } from './apiError'
import { sanitizeName } from './validators'

export const CATEGORY_COLORS = [
  '#0d7a5f', '#ea580c', '#6366f1', '#0891b2', '#f59e0b', '#dc2626',
  '#16a34a', '#8b5cf6', '#ca8a04', '#0f766e', '#be185d', '#334155',
]

export const CATEGORY_EMOJIS = [
  '📦', '🔧', '⚡', '🚿', '🪟', '🏗️', '🧪', '🪨', '🛡️', '📋',
  '🧹', '🚛', '💡', '🔑', '🌿', '🔥', '💧', '🎯', '🏠', '🔩',
]

export async function createCustomCategory({
  companyId,
  name,
  emoji = '📦',
  color = CATEGORY_COLORS[0],
  customCats = [],
  isDemo = false,
}) {
  const trimmed = String(name || '').trim()
  if (!trimmed) {
    return { error: 'Enter a category name' }
  }

  const allCats = [...SYS_CATS, ...customCats.filter(c => !SYS_CATS.find(sc => sc.n === c.n))]
  const existing = allCats.find(c => c.n.toLowerCase() === trimmed.toLowerCase())
  if (existing) {
    return { existing, category: existing }
  }

  const sanitizedName = sanitizeName(trimmed)
  const newCat = { n: sanitizedName, e: emoji || '📦', c: color || CATEGORY_COLORS[0] }

  if (
    isDemo
    || !companyId
    || companyId === 'demo'
    || (typeof navigator !== 'undefined' && !navigator.onLine)
  ) {
    return {
      category: newCat,
      nextCustomCats: [...customCats, newCat],
      localOnly: true,
    }
  }

  const row = {
    company_id: companyId,
    name: sanitizedName,
    emoji: newCat.e,
    color: newCat.c,
  }
  const result = await withApiError(
    () => supabase.from('categories').insert([row]),
    '[Categories] add'
  )

  if (!result.success) {
    if (result.error?.code === '23505') {
      return { category: newCat, nextCustomCats: [...customCats, newCat] }
    }
    const rawMsg = result.error?.message || ''
    if (/row-level security|permission denied/i.test(rawMsg)) {
      return {
        error: 'Run supabase/allow_employee_categories_insert.sql in Supabase SQL Editor so employees can add new categories.',
      }
    }
    return { error: rawMsg || 'Could not add category' }
  }

  return {
    category: newCat,
    nextCustomCats: [...customCats, newCat],
  }
}
