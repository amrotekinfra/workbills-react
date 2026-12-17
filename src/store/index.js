import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { isSupportedLocale } from '../i18n/locales'
import { normalizeTheme } from '../lib/theme'

// ── Role permissions ────────────────────────────────────────
export const ROLE = {
  canSeeSummary:  r => ['owner', 'partner'].includes(r),
  canSeeDash:     r => ['owner', 'partner'].includes(r),
  canSeeFinance:  r => ['owner', 'partner'].includes(r),
  canEdit:        r => ['owner', 'partner'].includes(r),
  canDelete:      r => ['owner', 'partner'].includes(r),
  canApprove:     r => ['owner', 'partner'].includes(r),
  canManageTeam:  r => r === 'owner',
  canManageGST:   r => r === 'owner',
  canManageCompliance: r => ['owner', 'partner'].includes(r),
  canViewAudit:   r => r === 'owner',
}

// ── Partner config helper ────────────────────────────────────
export const partnerConfig = co => {
  if (!co) return { partners: [], count: 0, isSolo: true, isMulti: false }
  let raw = co.partners || []
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { raw = [] } }
  const names = raw.map(p => (typeof p === 'object' ? p.name : p)).filter(Boolean)
  return { partners: names, count: names.length, isSolo: names.length <= 1, isMulti: names.length >= 2 }
}

// ── Persisted slice (survives reload) ───────────────────────
export const usePersistedStore = create(
  persist(
    set => ({
      activeCompany: null,
      activeProjectId: null,
      locale: 'en',
      theme: 'system',
      offlineQueue:  [],
      setActiveCompany:    co  => set(s => ({
        activeCompany: co,
        activeProjectId: s.activeCompany?.id === co?.id ? s.activeProjectId : null,
      })),
      setActiveProjectId: id => set(s => {
        const nextId = id || null
        return (s.activeProjectId || null) === nextId ? s : { activeProjectId: nextId }
      }),
      setLocale: locale => set({ locale: isSupportedLocale(locale) ? locale : 'en' }),
      setTheme: theme => set({ theme: normalizeTheme(theme) }),
      clearActiveCompany:  ()  => set({ activeCompany: null, activeProjectId: null }),
      addToOfflineQueue: row => set(s => ({
        offlineQueue: s.offlineQueue.some(existing => existing.id === row.id)
          ? s.offlineQueue
          : [...s.offlineQueue, { retryCount: 0, nextRetryAt: 0, ...row }],
      })),
      removeFromOfflineQueue: id => set(s => ({ offlineQueue: s.offlineQueue.filter(row => row.id !== id) })),
      updateOfflineQueueRow: (id, patch) => set(s => ({
        offlineQueue: s.offlineQueue.map(row => row.id === id ? { ...row, ...patch } : row),
      })),
      resetOfflineQueueRetries: () => set(s => ({
        offlineQueue: s.offlineQueue.map(row => ({ ...row, retryCount: 0, nextRetryAt: 0, lastError: null })),
      })),
      clearOfflineQueue:   ()  => set({ offlineQueue: [] }),
    }),
    { name: 'wb-store' }
  )
)

// ── Session slice (in-memory only) ──────────────────────────
export const useStore = create((set) => ({

  // Auth
  user:     null,
  role:     'owner',
  projectIds: [],
  isDemo:    false,
  authReady: false,   // true once initAuth() has finished — guards never redirect before this
  setUser:   u => set({ user: u }),
  setRole:  r => set({ role: r }),
  setProjectIds: ids => set({ projectIds: Array.isArray(ids) ? ids.map(String) : [] }),
  setIsDemo:  v => set({ isDemo: v }),
  setAuthReady: v => set({ authReady: v }),

  // Entries
  entries:     [],
  customCats:  [],
  setEntries:  e  => set({ entries: e }),
  addEntry:    e  => set(s => ({ entries: [e, ...s.entries] })),
  patchEntry:  (id, patch) => set(s => ({ entries: s.entries.map(e => e.id === id ? { ...e, ...patch } : e) })),
  dropEntry:   id => set(s => ({ entries: s.entries.filter(e => e.id !== id) })),
  setCustomCats: c => set({ customCats: c }),

  vendorLedger:     [],
  setVendorLedger:  rows => set({ vendorLedger: rows }),
  addVendorLedger:  row  => set(s => ({ vendorLedger: [row, ...s.vendorLedger] })),
  dropVendorLedger: id   => set(s => ({ vendorLedger: s.vendorLedger.filter(r => r.id !== id) })),
  
  incomes:     [],
  setIncomes:  inc  => set({ incomes: inc }),
  addIncome:   inc  => set(s => ({ incomes: [inc, ...s.incomes] })),
  patchIncome: (id, patch) => set(s => ({ incomes: s.incomes.map(i => i.id === id ? { ...i, ...patch } : i) })),
  dropIncome:  id   => set(s => ({ incomes: s.incomes.filter(i => i.id !== id) })),

  // UI
  panel:       'entries',
  syncStatus:  'live',
  isOnline:    navigator.onLine,
  editingId:        null,
  editingIncomeId:  null,
  setPanel:         p  => set({ panel: p }),
  setEditingIncomeId: id => set({ editingIncomeId: id }),
  setSyncStatus: (status) => set({ syncStatus: status }),
  setIsOnline: v  => set({ isOnline: v }),
  setEditingId: id => set({ editingId: id }),

  // Add-entry form state
  selPartner:  'S',
  selPayMode:  'UPI',
  setSelPartner: p => set({ selPartner: p }),
  setSelPayMode: m => set({ selPayMode: m }),

  // Entries filters
  filterPartner: 'all',
  filterMonth:   null,
  searchQ:       '',
  setFilterPartner: p => set({ filterPartner: p }),
  setFilterMonth:   m => set({ filterMonth: m }),
  setSearchQ:       q => set({ searchQ: q }),
}))
