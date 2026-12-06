import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConditionCode, SaltComponent } from './api'
import { tr } from './lang'
import { isNativeApp, prefGet, prefRemove, prefSet } from './native'

/**
 * "My medicines": a family medicine list kept ONLY in this browser (localStorage).
 * Nothing here is sent to or stored on our server. The safety check sends just the medicine names
 * and ticked conditions, the same as the report form does, and the server does not keep them.
 */

export type AgeGroup = '' | '0-12' | '13-25' | '26-45' | '46-64' | '65+'
export type ProfileSex = '' | 'female' | 'male' | 'other' | 'unknown'
export type HowOften = 'once_daily' | 'twice_daily' | 'thrice_daily' | 'when_needed' | 'other'

// Getters, so the label follows the EN | हिंदी switch where it is read.
export const HOW_OFTEN_LABEL: Record<HowOften, string> = {
  get once_daily() {
    return tr('Once a day', 'दिन में एक बार')
  },
  get twice_daily() {
    return tr('Twice a day', 'दिन में दो बार')
  },
  get thrice_daily() {
    return tr('Three times a day', 'दिन में तीन बार')
  },
  get when_needed() {
    return tr('Only when needed', 'सिर्फ़ ज़रूरत पड़ने पर')
  },
  get other() {
    return tr('Other', 'अन्य')
  },
}

export interface CabinetMedicine {
  id: string
  /** What the person typed or picked, e.g. "Dolo 650". */
  brand_input: string
  /** Catalogue name, e.g. "Dolo 650 Tablet". */
  resolved_brand: string
  salts: SaltComponent[]
  dose_text: string
  how_often: HowOften
  /** YYYY-MM-DD */
  started_on: string
  /** YYYY-MM-DD when stopped; empty while still taking it. */
  stopped_on: string
  added_at: string
}

export interface Profile {
  id: string
  /** A nickname such as "Me" or "Papa". We ask people not to use full names. */
  nickname: string
  age_group: AgeGroup
  sex?: ProfileSex
  state: string
  city: string
  conditions: ConditionCode[]
  medicines: CabinetMedicine[]
}

interface CabinetState {
  version: 1
  activeId: string | null
  profiles: Profile[]
}

const KEY = 'vigilrx.cabinet.v1'
const CABINET_EVENT = 'vigilrx:cabinet-changed'
const EMPTY: CabinetState = { version: 1, activeId: null, profiles: [] }

export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseCabinetState(raw: string | null): CabinetState | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.version !== 1 || !Array.isArray(parsed.profiles)) return null
    return parsed as CabinetState
  } catch {
    return null
  }
}

function load(): CabinetState {
  try {
    return parseCabinetState(localStorage.getItem(KEY)) ?? EMPTY
  } catch {
    return EMPTY
  }
}

function save(state: CabinetState) {
  const serialized = JSON.stringify(state)
  try {
    localStorage.setItem(KEY, serialized)
  } catch {
    // Storage full or blocked (private mode): the list still works until the page is closed.
  }
  if (isNativeApp()) {
    prefSet(KEY, serialized)
  }
  try {
    window.dispatchEvent(new CustomEvent(CABINET_EVENT, { detail: serialized }))
  } catch {
    // ignore
  }
}

export function useCabinet() {
  const [state, setState] = useState<CabinetState>(load)
  const hydratingRef = useRef(isNativeApp() && state.profiles.length === 0)

  useEffect(() => {
    if (hydratingRef.current || state === EMPTY) return
    save(state)
  }, [state])

  // Hydrate from Capacitor Preferences on native if localStorage was empty on mount.
  useEffect(() => {
    if (!hydratingRef.current) return
    let cancelled = false
    void prefGet(KEY).then((raw) => {
      if (cancelled) return
      const shouldApply = hydratingRef.current
      hydratingRef.current = false
      if (!shouldApply) return
      const parsed = parseCabinetState(raw)
      if (parsed && parsed.profiles.length > 0) {
        setState(parsed)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Keep two open tabs and sibling pages in the same tab in step.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) setState(load())
    }
    const onSameTab = (e: Event) => {
      const raw = (e as CustomEvent<string>).detail
      const parsed = parseCabinetState(raw)
      if (!parsed) return
      setState((prev) => (JSON.stringify(prev) === raw ? prev : parsed))
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener(CABINET_EVENT, onSameTab)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(CABINET_EVENT, onSameTab)
    }
  }, [])

  const active = state.profiles.find((p) => p.id === state.activeId) ?? state.profiles[0] ?? null

  const setActive = useCallback((id: string) => {
    hydratingRef.current = false
    setState((s) => ({ ...s, activeId: id }))
  }, [])

  const upsertProfile = useCallback((p: Profile) => {
    hydratingRef.current = false
    setState((s) => {
      const exists = s.profiles.some((x) => x.id === p.id)
      return {
        ...s,
        activeId: p.id,
        profiles: exists ? s.profiles.map((x) => (x.id === p.id ? p : x)) : [...s.profiles, p],
      }
    })
  }, [])

  const removeProfile = useCallback((id: string) => {
    hydratingRef.current = false
    setState((s) => {
      const profiles = s.profiles.filter((p) => p.id !== id)
      return { ...s, profiles, activeId: profiles[0]?.id ?? null }
    })
  }, [])

  const updateMedicines = useCallback(
    (profileId: string, fn: (meds: CabinetMedicine[]) => CabinetMedicine[]) => {
      hydratingRef.current = false
      setState((s) => ({
        ...s,
        profiles: s.profiles.map((p) => (p.id === profileId ? { ...p, medicines: fn(p.medicines) } : p)),
      }))
    },
    []
  )

  const wipeAll = useCallback(() => {
    hydratingRef.current = false
    try {
      localStorage.removeItem(KEY)
    } catch {
      // Ignore storage access errors in private mode.
    }
    prefRemove(KEY)
    setState(EMPTY)
  }, [])

  return { profiles: state.profiles, active, setActive, upsertProfile, removeProfile, updateMedicines, wipeAll }
}

/** Whole days between a YYYY-MM-DD date and today (0 = today). */
export function daysSince(iso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const [y, m, d] = iso.split('-').map(Number)
  const then = new Date(y, m - 1, d).getTime()
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return Math.round((today - then) / 86_400_000)
}

/** Report form's "when did it start after taking the medicine?" answer, guessed from the start date. */
export function onsetFromStart(iso: string): 'within_hours' | '1_to_7_days' | 'over_7_days' | 'unsure' {
  const n = daysSince(iso)
  if (n === null || n < 0) return 'unsure'
  if (n === 0) return 'within_hours'
  if (n <= 7) return '1_to_7_days'
  return 'over_7_days'
}
