import { readLocalSlice, syncWorkspaceSlice } from './companySync'

export const DEFAULT_MATERIALS = [
  { id: 'mat_cement',    name: 'Cement',     unit: 'Bags',   emoji: '🧱', linkedCat: 'Cement',                 threshold: 50,  color: '#8a4a00' },
  { id: 'mat_sand',      name: 'Sand',       unit: 'Loads',  emoji: '⛱️', linkedCat: 'Aggregates & Materials', threshold: 4,   color: '#ca8a04' },
  { id: 'mat_aggregate', name: 'Aggregate',  unit: 'Loads',  emoji: '🪨', linkedCat: 'Aggregates & Materials', threshold: 4,   color: '#0369a1' },
  { id: 'mat_steel',     name: 'Steel',      unit: 'MT',     emoji: '🔩', linkedCat: 'Steel & Iron',           threshold: 1,   color: '#374151' },
  { id: 'mat_bricks',    name: 'Bricks',     unit: '×1000',  emoji: '🏠', linkedCat: null,                     threshold: 2,   color: '#dc2626' },
]

export const loadInventoryData = companyId => {
  const cid = companyId || 'demo'
  const raw = readLocalSlice(cid, 'inventory', null)
  if (!raw) return { materials: DEFAULT_MATERIALS, movements: [] }
  return {
    materials: Array.isArray(raw.materials) && raw.materials.length ? raw.materials : DEFAULT_MATERIALS,
    movements: Array.isArray(raw.movements) ? raw.movements : [],
  }
}

export const saveInventoryData = (companyId, data, syncOpts) => {
  const cid = companyId || 'demo'
  return syncWorkspaceSlice(cid, 'inventory', data, syncOpts)
}

export const recordInventoryMovement = (companyId, movement, syncOpts) => {
  const current = loadInventoryData(companyId)
  const id = movement.id || (globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const next = {
    ...current,
    movements: [...current.movements, { ...movement, id }],
  }
  saveInventoryData(companyId, next, syncOpts)
  return next
}

export const getMaterialStockMap = (data, projFilter = 'all') => {
  const map = {}
  ;(data?.materials || []).forEach(m => { map[m.id] = { in: 0, out: 0 } })
  ;(data?.movements || []).forEach(mv => {
    if (!map[mv.materialId]) return
    if (projFilter !== 'all' && mv.projectId && mv.projectId !== projFilter) return
    if (mv.type === 'in') map[mv.materialId].in += Number(mv.qty) || 0
    if (mv.type === 'out') map[mv.materialId].out += Number(mv.qty) || 0
  })
  return map
}
