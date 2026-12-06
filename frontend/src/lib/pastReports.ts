// "Past reports": kept ONLY in this browser's localStorage under 'vigilrx.pastReports'.
// Zero server calls; never stores raw user free text (symptomPhrases) or PII.
import { useCallback, useSyncExternalStore } from 'react'
import type { SafetyReceiptResponse } from './api'
import type { CaseContext } from './caseExport'
import { isNativeApp, prefGet, prefRemove, prefSet } from './native'

export const PAST_REPORTS_KEY = 'vigilrx.pastReports'
export const MAX_PAST_REPORTS = 25

export interface SavedReport {
  id: string // receipt.report_id
  savedAt: string // ISO timestamp
  receipt: SafetyReceiptResponse
  context: CaseContext
  medicines: { brand: string; role: 'suspected' | 'concomitant' | 'previous'; dose: string }[]
  answers: {
    age_group: string
    city: string
    state: string
    onset_timing: string
    dechallenge: string
    concurrent_meds_flag: string
  }
}

const EMPTY_REPORTS: SavedReport[] = []
const listeners = new Set<() => void>()

let lastRaw: string | null | undefined = undefined
let cachedReports: SavedReport[] = EMPTY_REPORTS
let nativeHydrationAborted = false

function sanitizeReport(raw: unknown): SavedReport | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id.trim()) return null

  const receipt = r.receipt as SafetyReceiptResponse | undefined
  if (!receipt || typeof receipt !== 'object' || typeof receipt.report_id !== 'string' || !receipt.report_id.trim()) {
    return null
  }

  const savedAt = typeof r.savedAt === 'string' && r.savedAt ? r.savedAt : new Date().toISOString()

  const rawCtx = (r.context && typeof r.context === 'object' ? r.context : {}) as Record<string, unknown>
  const context: CaseContext = {}
  if (typeof rawCtx.age_group === 'string') context.age_group = rawCtx.age_group
  if (typeof rawCtx.district === 'string') context.district = rawCtx.district
  if (typeof rawCtx.state === 'string') context.state = rawCtx.state
  if (typeof rawCtx.onset_timing === 'string') context.onset_timing = rawCtx.onset_timing
  if (typeof rawCtx.dechallenge === 'string') context.dechallenge = rawCtx.dechallenge
  if (typeof rawCtx.concurrent_meds_flag === 'string') context.concurrent_meds_flag = rawCtx.concurrent_meds_flag
  if (rawCtx.roles && typeof rawCtx.roles === 'object' && !Array.isArray(rawCtx.roles)) {
    const cleanRoles: Record<string, string> = {}
    for (const [k, v] of Object.entries(rawCtx.roles as Record<string, unknown>)) {
      if (typeof v === 'string') cleanRoles[k] = v
    }
    context.roles = cleanRoles
  }

  const medicines = Array.isArray(r.medicines)
    ? r.medicines
        .filter(
          (m): m is Record<string, unknown> =>
            Boolean(m && typeof m === 'object' && typeof (m as Record<string, unknown>).brand === 'string')
        )
        .map((m) => ({
          brand: String(m.brand),
          role: (m.role === 'suspected' || m.role === 'concomitant' || m.role === 'previous'
            ? m.role
            : 'suspected') as 'suspected' | 'concomitant' | 'previous',
          dose: typeof m.dose === 'string' ? m.dose : '',
        }))
    : []

  const rawAns = (r.answers && typeof r.answers === 'object' ? r.answers : {}) as Record<string, unknown>
  const answers = {
    age_group: typeof rawAns.age_group === 'string' ? rawAns.age_group : '',
    city: typeof rawAns.city === 'string' ? rawAns.city : '',
    state: typeof rawAns.state === 'string' ? rawAns.state : '',
    onset_timing: typeof rawAns.onset_timing === 'string' ? rawAns.onset_timing : '',
    dechallenge: typeof rawAns.dechallenge === 'string' ? rawAns.dechallenge : '',
    concurrent_meds_flag: typeof rawAns.concurrent_meds_flag === 'string' ? rawAns.concurrent_meds_flag : '',
  }

  return {
    id: r.id,
    savedAt,
    receipt,
    context,
    medicines,
    answers,
  }
}

function normalizeReports(items: unknown[]): SavedReport[] {
  const seen = new Set<string>()
  const result: SavedReport[] = []
  for (const item of items) {
    const clean = sanitizeReport(item)
    if (!clean || seen.has(clean.id)) continue
    seen.add(clean.id)
    result.push(clean)
    if (result.length >= MAX_PAST_REPORTS) break
  }
  return result
}

function readReportsFromStorage(): SavedReport[] {
  if (typeof localStorage === 'undefined') return cachedReports
  let raw: string | null
  try {
    raw = localStorage.getItem(PAST_REPORTS_KEY)
  } catch {
    return cachedReports
  }
  if (raw === lastRaw) return cachedReports
  lastRaw = raw
  if (!raw) {
    cachedReports = EMPTY_REPORTS
    return cachedReports
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      cachedReports = EMPTY_REPORTS
      return cachedReports
    }
    cachedReports = normalizeReports(parsed)
    return cachedReports
  } catch {
    cachedReports = EMPTY_REPORTS
    return cachedReports
  }
}

function persistReports(items: SavedReport[]): SavedReport[] {
  if (typeof localStorage === 'undefined') {
    prefSet(PAST_REPORTS_KEY, JSON.stringify(items))
    return items
  }
  const write = (slice: SavedReport[]): SavedReport[] | null => {
    try {
      const serialized = JSON.stringify(slice)
      localStorage.setItem(PAST_REPORTS_KEY, serialized)
      lastRaw = serialized
      prefSet(PAST_REPORTS_KEY, serialized)
      return slice
    } catch {
      return null
    }
  }
  const direct = write(items)
  if (direct) return direct
  // Quota error: trim oldest entries down (half, then 1) and retry.
  if (items.length <= 1) return items
  const half = write(items.slice(0, Math.max(1, Math.floor(items.length / 2))))
  if (half) return half
  const single = write(items.slice(0, 1))
  return single ?? items
}

function emit() {
  listeners.forEach((l) => l())
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === PAST_REPORTS_KEY || e.key === null) {
      lastRaw = undefined
      readReportsFromStorage()
      emit()
    }
  })
}

export function loadPastReports(): SavedReport[] {
  return readReportsFromStorage()
}

export function savePastReport(entry: SavedReport): void {
  const clean = sanitizeReport(entry)
  if (!clean) return
  nativeHydrationAborted = true
  const current = readReportsFromStorage()
  const next = [clean, ...current.filter((r) => r.id !== clean.id)].slice(0, MAX_PAST_REPORTS)
  cachedReports = persistReports(next)
  emit()
}

export function deletePastReport(reportId: string): void {
  nativeHydrationAborted = true
  const current = readReportsFromStorage()
  const next = current.filter((r) => r.id !== reportId)
  if (next.length === current.length) return
  cachedReports = persistReports(next)
  emit()
}

export function clearPastReports(): void {
  nativeHydrationAborted = true
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(PAST_REPORTS_KEY)
    } catch {
      // Ignore storage access errors in private mode.
    }
  }
  prefRemove(PAST_REPORTS_KEY)
  lastRaw = null
  cachedReports = EMPTY_REPORTS
  emit()
}

/** Restore past reports from native Preferences if localStorage is empty on native startup. */
export async function hydratePastReportsFromNative(): Promise<void> {
  if (!isNativeApp() || typeof localStorage === 'undefined') return
  try {
    if (localStorage.getItem(PAST_REPORTS_KEY)) return
  } catch {
    return
  }
  const raw = await prefGet(PAST_REPORTS_KEY)
  if (!raw || nativeHydrationAborted) return
  try {
    if (localStorage.getItem(PAST_REPORTS_KEY)) return
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return
    const normalized = normalizeReports(parsed)
    if (normalized.length === 0) return
    const serialized = JSON.stringify(normalized)
    localStorage.setItem(PAST_REPORTS_KEY, serialized)
    lastRaw = serialized
    cachedReports = normalized
    emit()
  } catch {
    // Ignore malformed native preferences payload or storage errors.
  }
}

if (isNativeApp()) {
  void hydratePastReportsFromNative()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function getSnapshot(): SavedReport[] {
  return readReportsFromStorage()
}

function getServerSnapshot(): SavedReport[] {
  return EMPTY_REPORTS
}

export function usePastReports() {
  const reports = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  const saveReport = useCallback((entry: SavedReport) => savePastReport(entry), [])
  const deleteReport = useCallback((reportId: string) => deletePastReport(reportId), [])
  const clearReports = useCallback(() => clearPastReports(), [])

  return { reports, saveReport, deleteReport, clearReports }
}
