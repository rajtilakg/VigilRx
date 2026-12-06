import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  History,
  Lock,
  Pencil,
  Pill,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  api,
  ConditionCode,
  ConditionRiskAlert,
  DrugIdentityResult,
  DrugInteractionAlert,
  DrugSearchCandidate,
  DuplicateIngredientAlert,
  PlaceList,
} from '../lib/api'
import {
  AgeGroup,
  CabinetMedicine,
  daysSince,
  HOW_OFTEN_LABEL,
  HowOften,
  newId,
  onsetFromStart,
  Profile,
  ProfileSex,
  todayIso,
  useCabinet,
} from '../lib/cabinet'
import { ADVICE, CONDITIONS, conditionLabel, listWords, plainSymptom } from '../lib/plainLanguage'
import { errorText, getLang, tr } from '../lib/lang'
import { INTERACTION_SEVERITY, InteractionAlertBox, interactionPair } from '../components/InteractionAlerts'
import { StripScanButton } from '../components/StripScanButton'
import { ShareWhatsAppControl } from '../components/ShareWhatsAppControl'
import { SafetyReceiptCard } from '../components/SafetyReceiptCard'
import { buildCaseRecord, downloadJson } from '../lib/caseExport'
import { isNativeApp, nativeShareText } from '../lib/native'
import { SavedReport, usePastReports } from '../lib/pastReports'
import { buildCabinetShareText } from '../lib/shareText'
import type { ReportPrefill } from './ReportIntakePage'

const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-8'
const inputClass =
  'w-full min-h-11 rounded-xl border-2 border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-[#0F766E] focus:outline-none sm:min-h-12 sm:px-4 sm:text-base'
const chip = (active: boolean) =>
  `inline-flex min-h-10 items-center gap-2 rounded-xl border-2 px-3 py-1.5 text-sm font-medium cursor-pointer sm:min-h-12 sm:px-4 sm:py-2 sm:text-base ${
    active ? 'border-[#0F766E] bg-teal-50 text-[#0B5E58]' : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400'
  }`
const btnPrimary =
  'inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0F766E] px-3 text-sm font-semibold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer sm:min-h-12 sm:px-4 sm:text-base'
const btnGhost =
  'inline-flex min-h-10 items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer sm:min-h-12 sm:px-4 sm:text-base'

const AGE_GROUPS: { id: Exclude<AgeGroup, ''>; en: string; hi: string }[] = [
  { id: '0-12', en: 'Child (0–12)', hi: 'बच्चा (0–12)' },
  { id: '13-25', en: '13–25', hi: '13–25' },
  { id: '26-45', en: '26–45', hi: '26–45' },
  { id: '46-64', en: '46–64', hi: '46–64' },
  { id: '65+', en: '65 or older', hi: '65 या उससे ज़्यादा' },
]
const ageLabel = (id: AgeGroup) => {
  const a = AGE_GROUPS.find((x) => x.id === id)
  return a ? tr(a.en, a.hi) : id
}

const SEX_OPTIONS: { id: Exclude<ProfileSex, ''>; en: string; hi: string }[] = [
  { id: 'female', en: 'Female', hi: 'महिला' },
  { id: 'male', en: 'Male', hi: 'पुरुष' },
  { id: 'other', en: 'Other', hi: 'अन्य' },
  { id: 'unknown', en: 'Prefer not to say', hi: 'नहीं बताना चाहते' },
]

const blankProfile = (): Profile => ({
  id: newId(),
  nickname: '',
  age_group: '',
  sex: '',
  state: '',
  city: '',
  conditions: [],
  medicines: [],
})

const isMe = (name: string) => name.trim().toLowerCase() === 'me'
/** "Your medicines" / "Papa’s medicines" in the chosen language. */
const medicinesOf = (name: string) =>
  isMe(name) ? tr('Your medicines', 'आपकी दवाइयाँ') : tr(`${name}’s medicines`, `${name} की दवाइयाँ`)
const possessiveMid = (name: string) => (isMe(name) ? tr('your', 'आपकी') : tr(`${name}’s`, `${name} की`))
const orWords = (items: string[]) =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join('; ')}; ${tr('or', 'या')} ${items[items.length - 1]}`
const condName = (c: ConditionRiskAlert) =>
  getLang() === 'hi' ? c.condition_label_hi || conditionLabel(c.condition) : c.condition_label
const condWhy = (c: ConditionRiskAlert) => tr(c.why, c.why_hi || c.why)
const condGoNow = (c: ConditionRiskAlert) => (getLang() === 'hi' && c.go_now_if_hi?.length ? c.go_now_if_hi : c.go_now_if)
const ddiWhy = (d: DrugInteractionAlert) => tr(d.why, d.why_hi || d.why)

// ---------------------------------------------------------------------------------------------
// Profile editor
// ---------------------------------------------------------------------------------------------

const ProfileEditor: React.FC<{
  initial: Profile
  isNew: boolean
  onSave: (p: Profile) => void
  onCancel?: () => void
  onDelete?: () => void
}> = ({ initial, isNew, onSave, onCancel, onDelete }) => {
  const [p, setP] = useState<Profile>(initial)
  const [places, setPlaces] = useState<PlaceList | null>(null)
  useEffect(() => {
    api.getPlaces().then(setPlaces).catch(() => setPlaces(null))
  }, [])
  const towns = places?.states.find((s) => s.name === p.state)?.towns ?? []
  const toggle = (c: ConditionCode) =>
    setP((x) => ({ ...x, conditions: x.conditions.includes(c) ? x.conditions.filter((y) => y !== c) : [...x.conditions, c] }))

  return (
    <form
      className={`${card} space-y-6`}
      onSubmit={(e) => {
        e.preventDefault()
        if (p.nickname.trim()) onSave({ ...p, nickname: p.nickname.trim() })
      }}
    >
      <h2 className="text-xl font-semibold text-slate-900">
        {isNew ? tr('Add a person', 'व्यक्ति जोड़ें') : tr(`Edit ${initial.nickname}`, `${initial.nickname} का विवरण बदलें`)}
      </h2>

      <label className="block">
        <span className="mb-1.5 block font-medium text-slate-900">{tr('What should we call them?', 'इन्हें क्या कहकर बुलाएँ?')}</span>
        <input
          value={p.nickname}
          onChange={(e) => setP({ ...p, nickname: e.target.value })}
          maxLength={20}
          placeholder={tr('For example: Me, Papa, Dadi', 'जैसे: Me, Papa, Dadi')}
          className={inputClass}
          autoFocus
        />
        <span className="mt-1 block text-slate-600">
          {tr('A nickname is enough. Please don’t use full names.', 'घर का नाम काफ़ी है। कृपया पूरा नाम न लिखें।')}
        </span>
      </label>

      <fieldset className="space-y-2">
        <legend className="font-medium text-slate-900">{tr('Age group', 'उम्र का समूह')}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {AGE_GROUPS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={p.age_group === a.id}
              onClick={() => setP({ ...p, age_group: a.id })}
              className={chip(p.age_group === a.id)}
            >
              {tr(a.en, a.hi)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium text-slate-900">{tr('Sex (optional)', 'लिंग (वैकल्पिक)')}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {SEX_OPTIONS.map((sx) => (
            <button
              key={sx.id}
              type="button"
              role="radio"
              aria-checked={(p.sex ?? '') === sx.id}
              onClick={() => setP({ ...p, sex: sx.id })}
              className={chip((p.sex ?? '') === sx.id)}
            >
              {tr(sx.en, sx.hi)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium text-slate-900">{tr('Health conditions', 'बीमारियाँ')}</legend>
        <p className="text-slate-600">
          {tr(
            'We use these to warn about medicines that need extra care. Tick any that apply.',
            'इनसे हम उन दवाओं के बारे में चेताते हैं जिनमें ख़ास सावधानी चाहिए। जो लागू हों, उन पर निशान लगाएँ।'
          )}
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {CONDITIONS.map((c) => (
            <label key={c.code} className={`${chip(p.conditions.includes(c.code))} justify-start`}>
              <input
                type="checkbox"
                checked={p.conditions.includes(c.code)}
                onChange={() => toggle(c.code)}
                className="h-5 w-5 accent-[#0F766E]"
              />
              <span>{tr(c.en, c.hi)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium text-slate-900">
          {tr('Where they live', 'कहाँ रहते हैं')}{' '}
          <span className="font-normal text-slate-500">
            {tr('(optional, saves typing when reporting)', '(ज़रूरी नहीं; रिपोर्ट करते समय लिखना बचता है)')}
          </span>
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <select
            aria-label={tr('State', 'राज्य')}
            value={p.state}
            onChange={(e) => setP({ ...p, state: e.target.value, city: '' })}
            className={`${inputClass} cursor-pointer`}
          >
            <option value="">{places ? tr('State', 'राज्य') : tr('Loading…', 'लोड हो रहा है…')}</option>
            {places?.states.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            aria-label={tr('Town or district', 'शहर या ज़िला')}
            value={p.city}
            disabled={!p.state}
            onChange={(e) => setP({ ...p, city: e.target.value })}
            className={`${inputClass} cursor-pointer disabled:bg-slate-100`}
          >
            <option value="">
              {p.state ? tr('Town or district', 'शहर या ज़िला') : tr('Choose a state first', 'पहले राज्य चुनें')}
            </option>
            {towns.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            {p.state && places && <option value={places.other}>{tr('Other (not in this list)', 'अन्य (इस सूची में नहीं)')}</option>}
          </select>
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!p.nickname.trim()} className={btnPrimary}>
          <CheckCircle2 className="h-5 w-5" />
          {tr('Save', 'सेव करें')}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={btnGhost}>
            {tr('Cancel', 'रद्द करें')}
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  tr(
                    `Remove ${initial.nickname} and their medicine list from this device?`,
                    `${initial.nickname} और उनकी दवाओं की सूची इस डिवाइस से हटाएँ?`
                  )
                )
              )
                onDelete()
            }}
            className="ml-auto inline-flex min-h-12 items-center gap-2 rounded-xl px-4 font-medium text-red-700 hover:bg-red-50 cursor-pointer"
          >
            <Trash2 className="h-5 w-5" />
            {tr('Remove person', 'व्यक्ति हटाएँ')}
          </button>
        )}
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------------------------
// Add-a-medicine search
// ---------------------------------------------------------------------------------------------

const AddMedicine: React.FC<{ onAdd: (input: string, identity: DrugIdentityResult) => void }> = ({ onAdd }) => {
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<DrugSearchCandidate[]>([])
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<{ input: string; identity: DrugIdentityResult } | null>(null)
  // Either our own message (not found) or a request error, shown in the chosen language.
  const [error, setError] = useState<{ notFound: string } | { err: unknown } | null>(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setCandidates([])
      return
    }
    const t = setTimeout(() => {
      api.searchDrugs(q).then(setCandidates).catch(() => setCandidates([]))
    }, 140)
    return () => clearTimeout(t)
  }, [query])

  const resolve = async (input: string) => {
    if (!input.trim()) return
    setBusy(true)
    setError(null)
    setPending(null)
    try {
      const identity = await api.resolveDrug(input)
      if (identity.identity_confidence === 'unresolved' || !identity.salts.length) {
        setError({ notFound: input })
      } else if (identity.needs_confirmation) {
        setPending({ input, identity })
      } else {
        onAdd(input, identity)
      }
      setQuery('')
      setCandidates([])
    } catch (e) {
      setError({ err: e })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 sm:left-3.5 sm:h-5 sm:w-5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  resolve(query)
                }
              }}
              aria-label={tr('Add a medicine', 'दवा जोड़ें')}
              placeholder={tr('Add a medicine: name on the strip, e.g. Dolo 650', 'दवा जोड़ें: पत्ती पर छपा नाम, जैसे Dolo 650')}
              className={`${inputClass} pl-9 sm:pl-11`}
            />
          </div>
          <button type="button" disabled={!query.trim() || busy} onClick={() => resolve(query)} className={`${btnGhost} shrink-0`}>
            <Plus className="h-5 w-5" />
            {busy ? tr('Adding…', 'जोड़ रहे हैं…') : tr('Add', 'जोड़ें')}
          </button>
        </div>
        {candidates.length > 0 && (
          <div className="absolute z-20 mt-1.5 max-h-80 w-full overflow-y-auto rounded-xl border border-slate-300 bg-white shadow-lg">
            {candidates.map((c) => (
              <button
                key={`${c.id}-${c.name}`}
                type="button"
                onClick={() => resolve(c.name)}
                className="block w-full border-b border-slate-100 px-4 py-3 text-left last:border-b-0 hover:bg-slate-50 cursor-pointer"
              >
                <div className="font-semibold text-slate-900">{c.name}</div>
                <div className="text-slate-700">
                  {c.salts.length
                    ? c.salts.map((s) => `${s.display_name}${s.strength ? ` (${s.strength})` : ''}`).join(' + ')
                    : tr('Ingredients not known', 'सामग्री पता नहीं')}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="text-red-800" role="alert">
          {'notFound' in error
            ? tr(
                `We could not find “${error.notFound}”. Try the name printed on the strip, e.g. “Dolo 650”.`,
                `“${error.notFound}” नहीं मिली। पत्ती पर छपा नाम लिखें, जैसे “Dolo 650”।`
              )
            : errorText(error.err, 'Something went wrong. Please try again.', 'कुछ गड़बड़ हो गई। फिर कोशिश करें।')}
        </p>
      )}

      {/* Read the name from a photo of the strip; each medicine still needs "Yes, add it". */}
      <StripScanButton onConfirm={(identity) => onAdd(identity.resolved_brand, identity)} />

      {pending && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p>
            {getLang() === 'hi' ? (
              <>
                क्या आपका मतलब <span className="font-semibold">{pending.identity.resolved_brand}</span> था? इसमें{' '}
                {listWords(pending.identity.salts.map((s) => s.display_name))} है।
              </>
            ) : (
              <>
                Did you mean <span className="font-semibold">{pending.identity.resolved_brand}</span>? It contains{' '}
                {listWords(pending.identity.salts.map((s) => s.display_name.toLowerCase()))}.
              </>
            )}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className={btnPrimary}
              onClick={() => {
                onAdd(pending.input, pending.identity)
                setPending(null)
              }}
            >
              {tr('Yes, add it', 'हाँ, जोड़ें')}
            </button>
            <button type="button" className={btnGhost} onClick={() => setPending(null)}>
              {tr('No', 'नहीं')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------

interface CheckResult {
  duplicates: DuplicateIngredientAlert[]
  conditions: ConditionRiskAlert[]
  interactions: DrugInteractionAlert[]
}

type MedAlerts = { dups: DuplicateIngredientAlert[]; conds: ConditionRiskAlert[]; ddis: DrugInteractionAlert[] }
const alertCount = (a: MedAlerts) => a.dups.length + a.conds.length + a.ddis.length

export const MyMedicinesPage: React.FC<{
  onReport: (prefill: ReportPrefill) => void
  focusPastReports?: number
}> = ({ onReport, focusPastReports = 0 }) => {
  const { profiles, active, setActive, upsertProfile, removeProfile, updateMedicines, wipeAll } = useCabinet()
  const { reports: pastReports, deleteReport, clearReports } = usePastReports()
  const [editing, setEditing] = useState<{ profile: Profile; isNew: boolean } | null>(null)
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const [showStopped, setShowStopped] = useState(false)
  const [openReport, setOpenReport] = useState<SavedReport | null>(null)
  const [includeNicknameInShare, setIncludeNicknameInShare] = useState(false)
  const pastReportsRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    setIncludeNicknameInShare(false)
  }, [active?.id])

  useEffect(() => {
    if (!focusPastReports) return
    setOpenReport(null)
    setEditing(null)
    const id = setTimeout(() => {
      pastReportsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
    return () => clearTimeout(id)
  }, [focusPastReports])

  const current = useMemo(() => (active?.medicines ?? []).filter((m) => !m.stopped_on), [active])
  const stopped = useMemo(() => (active?.medicines ?? []).filter((m) => m.stopped_on), [active])

  // The same checks as the report form: same ingredient twice, and medicines that need care with a condition.
  const checkKey = active ? JSON.stringify([active.id, current.map((m) => m.resolved_brand), active.conditions]) : ''
  useEffect(() => {
    if (!active || !current.length) {
      setCheck(null)
      return
    }
    let live = true
    setCheck(null)
    setCheckFailed(false)
    api
      .precheckSafety(
        current.map((m) => m.resolved_brand),
        [],
        active.conditions
      )
      .then(
        (r) =>
          live &&
          setCheck({
            duplicates: r.duplicate_alerts,
            conditions: r.condition_alerts ?? [],
            interactions: r.interaction_alerts ?? [],
          })
      )
      .catch(() => live && setCheckFailed(true))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey])

  if (openReport) {
    return (
      <div className="mx-auto max-w-3xl px-3.5 py-4 sm:px-6 sm:py-8">
        <SafetyReceiptCard
          receipt={openReport.receipt}
          medicines={openReport.medicines}
          answers={openReport.answers}
          savedAt={openReport.savedAt}
          onReset={() => setOpenReport(null)}
          resetLabel={tr('Back to My medicines', 'मेरी दवाइयों पर लौटें')}
        />
      </div>
    )
  }

  // First visit: start with "Me" straight away, while still showing any saved past reports below.
  if (!profiles.length && !editing) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
        <Intro />
        <ProfileEditor initial={{ ...blankProfile(), nickname: 'Me' }} isNew onSave={(p) => upsertProfile(p)} />
        <SavedPastReportsSection
          reports={pastReports}
          onOpen={setOpenReport}
          onDelete={deleteReport}
          sectionRef={pastReportsRef}
        />
        {pastReports.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-slate-600">
            <p className="flex items-center gap-2">
              <Lock className="h-4 w-4" />
              {tr('Saved only in this browser on this device.', 'सिर्फ़ इस डिवाइस के इस ब्राउज़र में सेव है।')}
            </p>
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    tr(
                      'Delete every person, medicine list, and saved past report on this device?',
                      'इस डिवाइस पर सेव हर व्यक्ति, दवाओं की हर सूची और पिछली सभी सेव रिपोर्टें मिटाएँ?'
                    )
                  )
                ) {
                  wipeAll()
                  clearReports()
                  setOpenReport(null)
                  setJustAdded(null)
                }
              }}
              className="min-h-11 font-medium text-red-700 underline-offset-4 hover:underline cursor-pointer"
            >
              {tr('Delete everything on this device', 'इस डिवाइस से सब कुछ मिटाएँ')}
            </button>
          </div>
        )}
      </div>
    )
  }

  if (editing) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
        <ProfileEditor
          initial={editing.profile}
          isNew={editing.isNew}
          onSave={(p) => {
            upsertProfile(p)
            setEditing(null)
            setJustAdded(null)
          }}
          onCancel={() => setEditing(null)}
          onDelete={
            editing.isNew
              ? undefined
              : () => {
                  removeProfile(editing.profile.id)
                  setEditing(null)
                  setJustAdded(null)
                }
          }
        />
      </div>
    )
  }

  if (!active) return null

  const addMedicine = (input: string, identity: DrugIdentityResult) => {
    const already = current.find((m) => m.resolved_brand === identity.resolved_brand)
    if (already) {
      setJustAdded(already.id)
      return
    }
    const med: CabinetMedicine = {
      id: newId(),
      brand_input: input,
      resolved_brand: identity.resolved_brand,
      salts: identity.salts,
      dose_text: identity.salts.map((s) => s.strength).filter(Boolean).join(' + '),
      how_often: 'once_daily',
      started_on: todayIso(),
      stopped_on: '',
      added_at: new Date().toISOString(),
    }
    updateMedicines(active.id, (meds) => [...meds, med])
    setJustAdded(med.id)
  }

  const patchMed = (id: string, patch: Partial<CabinetMedicine>) =>
    updateMedicines(active.id, (meds) => meds.map((m) => (m.id === id ? { ...m, ...patch } : m)))

  const alertsFor = (m: CabinetMedicine): MedAlerts => {
    const salts = new Set(m.salts.map((s) => s.display_name.toLowerCase()))
    return {
      dups: (check?.duplicates ?? []).filter((d) => d.brands.includes(m.resolved_brand)),
      conds: (check?.conditions ?? []).filter((c) => c.salts.some((s) => salts.has(s.toLowerCase()))),
      ddis: (check?.interactions ?? []).filter((d) => d.brands.includes(m.resolved_brand)),
    }
  }

  const report = (m: CabinetMedicine) => {
    const others = current.filter((x) => x.id !== m.id)
    onReport({
      // The nickname only; the report page words it in the chosen language.
      source: active.nickname,
      medicines: [
        { brand: m.resolved_brand, dose_text: m.dose_text, role: 'suspected' },
        ...others.map((x) => ({ brand: x.resolved_brand, dose_text: x.dose_text, role: 'concomitant' as const })),
      ],
      followUp: {
        age_group: active.age_group,
        sex: active.sex || '',
        state: active.state,
        city: active.city,
        medical_history: active.conditions,
        onset_timing: onsetFromStart(m.started_on),
        dechallenge: m.stopped_on ? 'unsure' : 'not_stopped',
        concurrent_meds_flag: others.length ? 'other_meds' : 'none',
      },
    })
  }

  const issueCount = (check?.duplicates.length ?? 0) + (check?.conditions.length ?? 0) + (check?.interactions.length ?? 0)

  const printForDoctor = () => {
    if (isNativeApp()) {
      void nativeShareText(
        medicinesOf(active.nickname),
        buildCabinetShareText(active, check, { includeNickname: true, lang: getLang() })
      )
      return
    }
    const done = () => {
      document.body.classList.remove('printing-medlist')
      window.removeEventListener('afterprint', done)
    }
    document.body.classList.add('printing-medlist')
    window.addEventListener('afterprint', done)
    // Let the browser apply the print layout before the dialog opens.
    setTimeout(() => window.print(), 50)
  }
  const added = justAdded ? current.find((m) => m.id === justAdded) : null
  const addedAlerts = added ? alertsFor(added) : null

  return (
    <>
    <div className="medlist-screen mx-auto max-w-3xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
      <Intro />

      {/* Who */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={tr('Family members', 'परिवार के लोग')}>
        <Users className="mr-1 h-5 w-5 text-slate-500" aria-hidden="true" />
        {profiles.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={p.id === active.id}
            onClick={() => {
              setActive(p.id)
              setJustAdded(null)
            }}
            className={chip(p.id === active.id)}
          >
            {p.nickname}
            <span className="rounded-full bg-slate-100 px-2 text-sm text-slate-700">
              {p.medicines.filter((m) => !m.stopped_on).length}
            </span>
          </button>
        ))}
        <button type="button" onClick={() => setEditing({ profile: blankProfile(), isNew: true })} className={btnGhost}>
          <UserPlus className="h-5 w-5" />
          {tr('Add person', 'व्यक्ति जोड़ें')}
        </button>
      </div>

      {/* Profile + list */}
      <section className={`${card} space-y-6`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">{medicinesOf(active.nickname)}</h2>
            <p className="mt-1 text-slate-700">
              {[
                active.age_group && tr(`Age ${ageLabel(active.age_group)}`, `उम्र ${ageLabel(active.age_group)}`),
                active.conditions.length
                  ? CONDITIONS.filter((c) => active.conditions.includes(c.code))
                      .map((c) => tr(c.en, c.hi))
                      .join(', ')
                  : tr('No conditions ticked', 'कोई बीमारी नहीं चुनी'),
                active.city,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={printForDoctor}
              disabled={!active.medicines.length}
              className={btnGhost}
              title={tr('A one-page list to show or hand to a doctor', 'डॉक्टर को दिखाने या देने के लिए एक पेज की सूची')}
            >
              <Printer className="h-4 w-4" />
              {tr('Print list for doctor', 'डॉक्टर के लिए सूची प्रिंट करें')}
            </button>
            <button type="button" onClick={() => setEditing({ profile: active, isNew: false })} className={btnGhost}>
              <Pencil className="h-4 w-4" />
              {tr('Edit details', 'विवरण बदलें')}
            </button>
          </div>
        </div>

        {current.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <ShareWhatsAppControl
              compact
              getText={() =>
                buildCabinetShareText(active, check, {
                  includeNickname: includeNicknameInShare,
                  lang: getLang(),
                })
              }
              title={medicinesOf(active.nickname)}
              includeNicknameOption={{
                checked: includeNicknameInShare,
                onChange: setIncludeNicknameInShare,
                nickname: active.nickname,
              }}
            />
          </div>
        )}

        <AddMedicine onAdd={addMedicine} />

        {/* What the check found for the medicine just added */}
        {added && addedAlerts && check && (
          <div
            role="status"
            className={`rounded-xl border p-4 ${
              addedAlerts.ddis.some((d) => d.severity === 'avoid_or_urgent_doctor')
                ? 'border-red-300 border-l-8 border-l-red-600 bg-red-50 text-red-950'
                : alertCount(addedAlerts)
                  ? 'border-amber-300 border-l-8 border-l-amber-500 bg-amber-50 text-amber-950'
                  : 'border-teal-200 border-l-8 border-l-teal-600 bg-teal-50 text-teal-950'
            }`}
          >
            {alertCount(addedAlerts) ? (
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                {getLang() === 'hi' ? (
                  <span>
                    <span className="font-semibold">{added.resolved_brand} जोड़ी गई। लेने से पहले जाँच लें:</span>{' '}
                    {addedAlerts.dups.map((d) => (
                      <span key={d.canonical_salt}>
                        इसमें वही दवा ({d.display_name}) है जो{' '}
                        {listWords(d.brands.filter((b) => b !== added.resolved_brand))} में है
                        {d.combined_single_intake_mg
                          ? `; दोनों की एक-एक गोली साथ लेने पर लगभग ${Math.round(d.combined_single_intake_mg)} mg`
                          : ''}
                        ।{' '}
                      </span>
                    ))}
                    {addedAlerts.conds.map((c) => (
                      <span key={c.rule_id}>{condName(c)} में इसके साथ ख़ास सावधानी चाहिए। </span>
                    ))}
                    {addedAlerts.ddis.map((d) => (
                      <span key={d.rule_id}>
                        {interactionPair(d)} साथ लेना जोखिम भरा है ({INTERACTION_SEVERITY[d.severity].badge}): {ddiWhy(d)}{' '}
                      </span>
                    ))}
                    डॉक्टर या फ़ार्मासिस्ट से पूछें।
                  </span>
                ) : (
                  <span>
                    <span className="font-semibold">Added {added.resolved_brand}. Please check before taking it:</span>{' '}
                    {addedAlerts.dups.map((d) => (
                      <span key={d.canonical_salt}>
                        it has the same medicine ({d.display_name.toLowerCase()}) as{' '}
                        {listWords(d.brands.filter((b) => b !== added.resolved_brand))}
                        {d.combined_single_intake_mg
                          ? `, about ${Math.round(d.combined_single_intake_mg)} mg if one of each is taken together`
                          : ''}
                        .{' '}
                      </span>
                    ))}
                    {addedAlerts.conds.map((c) => (
                      <span key={c.rule_id}>It needs extra care with {c.condition_label}. </span>
                    ))}
                    {addedAlerts.ddis.map((d) => (
                      <span key={d.rule_id}>
                        Taking {interactionPair(d).toLowerCase()} together is risky (
                        {INTERACTION_SEVERITY[d.severity].badge.toLowerCase()}): {d.why}{' '}
                      </span>
                    ))}
                    Ask a doctor or pharmacist.
                  </span>
                )}
              </p>
            ) : (
              <p className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" />
                <span>
                  <span className="font-semibold">{tr(`Added ${added.resolved_brand}.`, `${added.resolved_brand} जोड़ी गई।`)}</span>{' '}
                  {current.length > 1
                    ? tr(
                        `It doesn’t repeat an ingredient from ${possessiveMid(active.nickname)} other medicines or make a known risky pair with them`,
                        `इसमें ${possessiveMid(active.nickname)} दूसरी दवाओं वाली कोई सामग्री दोबारा नहीं है, और उनके साथ कोई जाना-पहचाना जोखिम भरा जोड़ा नहीं बनता`
                      )
                    : tr(
                        'It’s the only medicine on this list, so there is nothing to compare it with yet',
                        'इस सूची में यही अकेली दवा है, इसलिए अभी मिलाने के लिए कुछ नहीं है'
                      )}
                  {active.conditions.length
                    ? tr(', and there is no warning for the conditions ticked', ', और चुनी गई बीमारियों के लिए कोई चेतावनी नहीं है')
                    : ''}
                  {tr('.', '।')}
                </span>
              </p>
            )}
          </div>
        )}

        {/* Current list */}
        {current.length === 0 ? (
          <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-slate-600">
            {isMe(active.nickname)
              ? tr(
                  'No medicines yet. Add the ones you take now, including ones bought without a prescription.',
                  'अभी कोई दवा नहीं। जो दवाएँ आप अभी लेते हैं, उन्हें जोड़ें, बिना पर्चे के ख़रीदी दवाएँ भी।'
                )
              : tr(
                  'No medicines yet. Add the ones they take now, including ones bought without a prescription.',
                  'अभी कोई दवा नहीं। जो दवाएँ ये अभी लेते हैं, उन्हें जोड़ें, बिना पर्चे के ख़रीदी दवाएँ भी।'
                )}
          </p>
        ) : (
          <ul className="space-y-3">
            {current.map((m) => (
              <MedicineRow
                key={m.id}
                med={m}
                alerts={alertsFor(m)}
                onPatch={(patch) => patchMed(m.id, patch)}
                onRemove={() => {
                  updateMedicines(active.id, (meds) => meds.filter((x) => x.id !== m.id))
                  if (justAdded === m.id) setJustAdded(null)
                }}
                onReport={() => report(m)}
              />
            ))}
          </ul>
        )}

        {stopped.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowStopped((s) => !s)}
              className="min-h-11 font-medium text-[#0F766E] underline-offset-4 hover:underline cursor-pointer"
            >
              {showStopped
                ? tr(`Hide stopped medicines (${stopped.length})`, `बंद की गई दवाएँ छिपाएँ (${stopped.length})`)
                : tr(`Show stopped medicines (${stopped.length})`, `बंद की गई दवाएँ दिखाएँ (${stopped.length})`)}
            </button>
            {showStopped && (
              <ul className="mt-3 space-y-2">
                {stopped.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-4 py-3">
                    <span className="text-slate-700">
                      <span className="font-medium text-slate-900">{m.resolved_brand}</span> ·{' '}
                      {tr('stopped', 'बंद की')} {fmtDate(m.stopped_on)}
                    </span>
                    <span className="flex flex-wrap gap-2">
                      <button type="button" className={btnGhost} onClick={() => patchMed(m.id, { stopped_on: '' })}>
                        {tr('Taking again', 'फिर से ले रहे हैं')}
                      </button>
                      <button type="button" className={btnGhost} onClick={() => report(m)}>
                        {tr('Report a problem', 'परेशानी बताएँ')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Whole-list check */}
      {current.length > 1 || (current.length > 0 && active.conditions.length > 0) ? (
        <section className={`${card} space-y-3`}>
          <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
            <ShieldCheck className="h-6 w-6 text-[#0F766E]" />
            {isMe(active.nickname)
              ? tr('Safety check: your whole list', 'सुरक्षा जाँच: आपकी पूरी सूची')
              : tr(`Safety check: ${active.nickname}’s whole list`, `सुरक्षा जाँच: ${active.nickname} की पूरी सूची`)}
          </h2>
          {checkFailed ? (
            <p className="text-slate-700">
              {tr('The check could not run right now. Please try again in a moment.', 'अभी जाँच नहीं हो सकी। थोड़ी देर में फिर कोशिश करें।')}
            </p>
          ) : !check ? (
            <p className="text-slate-600">{tr('Checking…', 'जाँच हो रही है…')}</p>
          ) : issueCount === 0 ? (
            <p className="text-slate-700">
              {tr(
                'No ingredient appears twice, no known risky pair was found, and none is flagged for the conditions ticked. We check repeated ingredients, the conditions listed and a short list of well-known risky medicine pairs. It is not a full drug-interaction check.',
                'कोई सामग्री दो बार नहीं है, कोई जाना-पहचाना जोखिम भरा जोड़ा नहीं मिला, और चुनी गई बीमारियों के लिए किसी दवा पर चेतावनी नहीं है। हम दोहराई गई सामग्री, दी गई बीमारियाँ और जाने-पहचाने जोखिम भरे दवा-जोड़ों की एक छोटी सूची जाँचते हैं। यह दवाओं के आपसी असर की पूरी जाँच नहीं है।'
              )}
            </p>
          ) : (
            <div className="space-y-3">
              {check.interactions.map((d) => (
                <InteractionAlertBox key={d.rule_id} alert={d} />
              ))}
              {check.duplicates.map((d) => (
                <div key={d.canonical_salt} className="rounded-xl border border-amber-300 border-l-8 border-l-amber-500 bg-amber-50 p-4 text-amber-950">
                  {getLang() === 'hi' ? (
                    <>
                      <span className="font-semibold">{listWords(d.brands)} में एक ही दवा है</span> ({d.display_name})।
                      {d.combined_single_intake_mg
                        ? ` दोनों की एक-एक गोली साथ लेने पर लगभग ${Math.round(d.combined_single_intake_mg)} mg होता है।`
                        : ''}{' '}
                      इन्हें साथ लेने से यह दवा ज़रूरत से ज़्यादा हो सकती है।
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">{listWords(d.brands)} contain the same medicine</span> (
                      {d.display_name.toLowerCase()}).
                      {d.combined_single_intake_mg
                        ? ` One of each together is about ${Math.round(d.combined_single_intake_mg)} mg.`
                        : ''}{' '}
                      Taking them together can mean taking too much of it.
                    </>
                  )}
                </div>
              ))}
              {check.conditions.map((c) => (
                <div key={c.rule_id} className="rounded-xl border border-orange-300 border-l-8 border-l-orange-600 bg-orange-50 p-4 text-orange-950">
                  <span className="font-semibold">
                    {tr(
                      `${listWords(c.salts)} needs extra care with ${c.condition_label}.`,
                      `${condName(c)} में ${listWords(c.salts)} के साथ ख़ास सावधानी चाहिए।`
                    )}
                  </span>{' '}
                  {condWhy(c)}
                  {c.go_now_if.length > 0 && (
                    <span className="mt-1 block">
                      {tr('Get medical help quickly if there is:', 'इनमें से कुछ भी हो तो जल्दी डॉक्टरी मदद लें:')} {orWords(condGoNow(c))}
                      {tr('.', '।')}
                    </span>
                  )}
                </div>
              ))}
              <p className="text-slate-600">
                {tr(
                  'Don’t stop a prescribed medicine on your own. Ask a doctor or pharmacist.',
                  'डॉक्टर की लिखी दवा अपने-आप बंद न करें। डॉक्टर या फ़ार्मासिस्ट से पूछें।'
                )}
              </p>
            </div>
          )}
        </section>
      ) : null}

      <SavedPastReportsSection
        reports={pastReports}
        onOpen={setOpenReport}
        onDelete={deleteReport}
        sectionRef={pastReportsRef}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 text-slate-600">
        <p className="flex items-center gap-2">
          <Lock className="h-4 w-4" />
          {tr('Saved only in this browser on this device.', 'सिर्फ़ इस डिवाइस के इस ब्राउज़र में सेव है।')}
        </p>
        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                tr(
                  'Delete every person, medicine list, and saved past report on this device?',
                  'इस डिवाइस पर सेव हर व्यक्ति, दवाओं की हर सूची और पिछली सभी सेव रिपोर्टें मिटाएँ?'
                )
              )
            ) {
              wipeAll()
              clearReports()
              setOpenReport(null)
              setJustAdded(null)
            }
          }}
          className="min-h-11 font-medium text-red-700 underline-offset-4 hover:underline cursor-pointer"
        >
          {tr('Delete everything on this device', 'इस डिवाइस से सब कुछ मिटाएँ')}
        </button>
      </div>
    </div>
    <PrintableMedicineList profile={active} check={check} />
    </>
  )
}

// ---------------------------------------------------------------------------------------------
// One-page list to print for a doctor (client-side only; nothing is sent or stored)
// ---------------------------------------------------------------------------------------------

const RECENTLY_STOPPED_DAYS = 90

const fmtDate = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—'
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(getLang() === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

const saltsText = (m: CabinetMedicine) =>
  m.salts.map((s) => `${s.display_name}${s.strength ? ` ${s.strength}` : ''}`).join(' + ') || '—'

const PrintableMedicineList: React.FC<{ profile: Profile; check: CheckResult | null }> = ({ profile, check }) => {
  const current = profile.medicines.filter((m) => !m.stopped_on)
  const stopped = profile.medicines.filter((m) => {
    const d = m.stopped_on ? daysSince(m.stopped_on) : null
    return d !== null && d <= RECENTLY_STOPPED_DAYS
  })
  const age = profile.age_group ? ageLabel(profile.age_group) : ''
  const place = [profile.city, profile.state].filter(Boolean).join(', ')
  const conditions = CONDITIONS.filter((c) => profile.conditions.includes(c.code)).map((c) => tr(c.en, c.hi))
  const th = 'border-b border-slate-400 px-1.5 py-1 text-left font-semibold'
  const td = 'border-b border-slate-200 px-1.5 py-1 align-top'

  return (
    <article className="print-sheet text-[10pt] leading-snug text-black" aria-hidden="true">
      <div className="border-b-2 border-black pb-2">
        <h1 className="text-[15pt] font-bold">{tr('Medicine list for the doctor', 'डॉक्टर के लिए दवाओं की सूची')}</h1>
        <p>
          <span className="font-semibold">{profile.nickname}</span>
          {age ? tr(` · Age group ${age}`, ` · उम्र का समूह ${age}`) : ''}
          {place ? ` · ${place}` : ''} · {tr('Printed', 'प्रिंट की तारीख़')} {fmtDate(todayIso())}
        </p>
        <p>
          <span className="font-semibold">{tr('Health conditions:', 'बीमारियाँ:')} </span>
          {conditions.length ? conditions.join(', ') : tr('None ticked', 'कोई नहीं चुनी')}
        </p>
      </div>

      <h2 className="mt-3 text-[11pt] font-bold">{tr(`Taking now (${current.length})`, `अभी ले रहे हैं (${current.length})`)}</h2>
      {current.length ? (
        <table className="mt-1 w-full border-collapse">
          <thead>
            <tr>
              <th className={th}>{tr('Medicine (brand)', 'दवा (ब्रांड)')}</th>
              <th className={th}>{tr('Contains', 'इसमें है')}</th>
              <th className={th}>{tr('Dose', 'खुराक')}</th>
              <th className={th}>{tr('How often', 'कितनी बार')}</th>
              <th className={th}>{tr('Started', 'शुरू की')}</th>
            </tr>
          </thead>
          <tbody>
            {current.map((m) => (
              <tr key={m.id}>
                <td className={`${td} font-semibold`}>{m.resolved_brand}</td>
                <td className={td}>{saltsText(m)}</td>
                <td className={td}>{m.dose_text || '—'}</td>
                <td className={td}>{HOW_OFTEN_LABEL[m.how_often]}</td>
                <td className={td}>{fmtDate(m.started_on)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{tr('None recorded.', 'कोई दर्ज नहीं।')}</p>
      )}

      {stopped.length > 0 && (
        <>
          <h2 className="mt-3 text-[11pt] font-bold">
            {tr(
              `Stopped in the last ${RECENTLY_STOPPED_DAYS} days (${stopped.length})`,
              `पिछले ${RECENTLY_STOPPED_DAYS} दिनों में बंद की गईं (${stopped.length})`
            )}
          </h2>
          <table className="mt-1 w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>{tr('Medicine (brand)', 'दवा (ब्रांड)')}</th>
                <th className={th}>{tr('Contains', 'इसमें है')}</th>
                <th className={th}>{tr('Dose', 'खुराक')}</th>
                <th className={th}>{tr('Started', 'शुरू की')}</th>
                <th className={th}>{tr('Stopped', 'बंद की')}</th>
              </tr>
            </thead>
            <tbody>
              {stopped.map((m) => (
                <tr key={m.id}>
                  <td className={`${td} font-semibold`}>{m.resolved_brand}</td>
                  <td className={td}>{saltsText(m)}</td>
                  <td className={td}>{m.dose_text || '—'}</td>
                  <td className={td}>{fmtDate(m.started_on)}</td>
                  <td className={td}>{fmtDate(m.stopped_on)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2 className="mt-3 text-[11pt] font-bold">{tr('Alerts on the current list', 'अभी की सूची पर चेतावनियाँ')}</h2>
      {!check ? (
        <p>
          {current.length
            ? tr('The automatic check had not finished when this was printed.', 'प्रिंट करते समय अपने-आप होने वाली जाँच पूरी नहीं हुई थी।')
            : tr('No current medicines.', 'अभी कोई दवा नहीं।')}
        </p>
      ) : check.interactions.length + check.duplicates.length + check.conditions.length === 0 ? (
        <p>
          {tr(
            'No repeated ingredient, no listed high-risk pair, and no caution for the conditions ticked.',
            'कोई सामग्री दोहराई नहीं गई, सूची का कोई ज़्यादा जोखिम वाला जोड़ा नहीं, और चुनी गई बीमारियों के लिए कोई सावधानी नहीं।'
          )}
        </p>
      ) : (
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {check.interactions.map((d) => (
            <li key={d.rule_id}>
              <span className="font-semibold">
                {tr('Interaction', 'आपसी असर')} ({INTERACTION_SEVERITY[d.severity].doctor}): {d.salts_a.join('/')} +{' '}
                {d.salts_b.join('/')}
              </span>{' '}
              [{d.brands.join(' + ')}]. {tr(d.clinical_note, d.clinical_note_hi || d.clinical_note)}
            </li>
          ))}
          {check.duplicates.map((d) => (
            <li key={d.canonical_salt}>
              <span className="font-semibold">
                {tr('Duplicate ingredient:', 'दोहराई गई सामग्री:')} {d.display_name}
              </span>{' '}
              {tr('in', 'इनमें:')} {d.brands.join(' + ')}
              {d.combined_single_intake_mg
                ? tr(
                    ` (~${Math.round(d.combined_single_intake_mg)} mg if one of each is taken together)`,
                    ` (एक-एक साथ लेने पर ~${Math.round(d.combined_single_intake_mg)} mg)`
                  )
                : ''}
              {tr('.', '।')}
            </li>
          ))}
          {check.conditions.map((c) => (
            <li key={c.rule_id}>
              <span className="font-semibold">
                {tr(
                  `Caution: ${c.salts.join(', ')} with ${c.condition_label}.`,
                  `सावधानी: ${condName(c)} में ${c.salts.join(', ')}।`
                )}
              </span>{' '}
              {condWhy(c)}
            </li>
          ))}
        </ul>
      )}

      <footer className="mt-4 border-t border-slate-400 pt-2 text-[8.5pt] text-slate-700">
        {tr(
          'Family-kept list from VigilRx, stored only on this device. Not a prescription. Ingredients were matched from the Indian medicine catalogue; please check them against the packs. The interaction check covers a short curated list of high-risk pairs only.',
          'VigilRx में परिवार की रखी सूची, सिर्फ़ इसी डिवाइस पर सेव। यह पर्चा नहीं है। सामग्री भारतीय दवा सूची से मिलाई गई है; कृपया पैक से जाँच लें। आपसी असर की जाँच सिर्फ़ ज़्यादा जोखिम वाले जोड़ों की एक छोटी, चुनी हुई सूची पर है।'
        )}
      </footer>
    </article>
  )
}

const Intro: React.FC = () => (
  <div className="space-y-3">
    <h1 className="text-xl font-bold text-slate-900 sm:text-3xl">{tr('My medicines', 'मेरी दवाइयाँ')}</h1>
    <p className="text-sm text-slate-700 sm:text-lg">
      {tr(
        'Keep a list of the medicines each person in your family takes. Every new medicine is checked against the rest of their list, and if something goes wrong, the report is already half filled in.',
        'परिवार में हर व्यक्ति की दवाओं की सूची रखें। हर नई दवा उनकी बाकी सूची से मिलाकर जाँची जाती है, और कुछ गड़बड़ हो तो रिपोर्ट आधी पहले से भरी मिलती है।'
      )}
    </p>
    <p className="flex items-start gap-2 rounded-xl bg-slate-100 px-3 py-2.5 text-xs text-slate-700 sm:px-4 sm:py-3 sm:text-sm">
      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-600 sm:h-5 sm:w-5" />
      <span>
        {tr(
          'This list stays on this device. There is no account, and nothing here is saved on our server. To run the safety check we send only the medicine names and the conditions ticked, and we don’t keep them.',
          'यह सूची इसी डिवाइस पर रहती है। कोई अकाउंट नहीं है, और यहाँ का कुछ भी हमारे सर्वर पर सेव नहीं होता। सुरक्षा जाँच के लिए हम सिर्फ़ दवाओं के नाम और चुनी गई बीमारियाँ भेजते हैं, और उन्हें रखते नहीं।'
        )}
      </span>
    </p>
  </div>
)

const MedicineRow: React.FC<{
  med: CabinetMedicine
  alerts: MedAlerts
  onPatch: (p: Partial<CabinetMedicine>) => void
  onRemove: () => void
  onReport: () => void
}> = ({ med, alerts, onPatch, onRemove, onReport }) => {
  const days = daysSince(med.started_on)
  const flagged = alertCount(alerts) > 0
  return (
    <li className={`rounded-xl border-2 bg-white p-4 ${flagged ? 'border-amber-300' : 'border-slate-200'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Pill className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
            <span className="text-lg font-semibold text-slate-900">{med.resolved_brand}</span>
            {flagged && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-0.5 text-sm font-medium text-amber-900">
                <AlertTriangle className="h-4 w-4" />
                {tr('Check this', 'इसे जाँचें')}
              </span>
            )}
          </div>
          <div className="mt-1 text-slate-700">
            {med.salts.map((s) => `${s.display_name}${s.strength ? ` ${s.strength}` : ''}`).join(' + ')}
          </div>
          {days !== null && days >= 0 && (
            <div className="mt-0.5 text-sm text-slate-600">
              {days === 0
                ? tr('Started today', 'आज शुरू की')
                : tr(`Taking for ${days} day${days === 1 ? '' : 's'}`, `${days} दिन से ले रहे हैं`)}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onReport}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl border-2 border-red-200 bg-white px-3 text-sm font-semibold text-red-800 hover:bg-red-50 cursor-pointer sm:min-h-12 sm:px-4 sm:text-base"
        >
          <AlertTriangle className="h-4 w-4 sm:h-5 sm:w-5" />
          {tr('Report a problem', 'परेशानी बताएँ')}
        </button>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <label className="block min-w-0">
          <span className="mb-1 block text-sm text-slate-600">{tr('Dose', 'खुराक')}</span>
          <input
            value={med.dose_text}
            onChange={(e) => onPatch({ dose_text: e.target.value })}
            placeholder={tr('e.g. 650 mg', 'जैसे 650 mg')}
            className={inputClass}
          />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm text-slate-600">{tr('How often', 'कितनी बार')}</span>
          <select
            value={med.how_often}
            onChange={(e) => onPatch({ how_often: e.target.value as HowOften })}
            className={`${inputClass} cursor-pointer`}
          >
            {(Object.keys(HOW_OFTEN_LABEL) as HowOften[]).map((k) => (
              <option key={k} value={k}>
                {HOW_OFTEN_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-sm text-slate-600">{tr('Started on', 'कब शुरू की')}</span>
          <input
            type="date"
            value={med.started_on}
            max={todayIso()}
            onChange={(e) => onPatch({ started_on: e.target.value })}
            className={inputClass}
          />
        </label>
        <div className="flex items-end gap-2">
          <button type="button" onClick={() => onPatch({ stopped_on: todayIso() })} className={btnGhost}>
            {tr('Stopped', 'बंद कर दी')}
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={tr(`Remove ${med.resolved_brand}`, `${med.resolved_brand} हटाएँ`)}
            className="flex h-12 w-12 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <Trash2 className="h-5 w-5" />
          </button>
        </div>
      </div>
    </li>
  )
}

// ---------------------------------------------------------------------------------------------
// Saved past reports (on this device only; capped at 25 most recent; never sent back to server)
// ---------------------------------------------------------------------------------------------

const ADVICE_BADGE: Record<string, string> = {
  red: 'bg-red-100 text-red-900',
  orange: 'bg-orange-100 text-orange-950',
  yellow: 'bg-amber-100 text-amber-950',
  green: 'bg-emerald-100 text-emerald-950',
  grey: 'bg-slate-100 text-slate-800',
}

const SavedPastReportsSection: React.FC<{
  reports: SavedReport[]
  onOpen: (r: SavedReport) => void
  onDelete: (id: string) => void
  sectionRef: React.RefObject<HTMLElement | null>
}> = ({ reports, onOpen, onDelete, sectionRef }) => {
  const locale = getLang() === 'hi' ? 'hi-IN' : 'en-IN'
  return (
    <section id="saved-past-reports" ref={sectionRef} className={`${card} space-y-4`}>
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
          <History className="h-6 w-6 text-[#0F766E]" aria-hidden="true" />
          {tr('Saved past reports (on this device)', 'पिछली सेव की गई रिपोर्टें (इस डिवाइस पर)')}
        </h2>
        <p className="mt-1 text-slate-700">
          {tr(
            'Up to 25 recent receipts kept only in this browser so you can show a doctor or print them later. Never fetched from the server.',
            'आपकी हाल की अधिकतम 25 रिपोर्टें सिर्फ़ इसी ब्राउज़र में सहेजी जाती हैं ताकि आप बाद में डॉक्टर को दिखा सकें या प्रिंट कर सकें। ये सर्वर से नहीं मँगवाई जातीं।'
          )}
        </p>
      </div>

      {reports.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-4 py-5 text-center text-slate-600">
          {tr(
            'No saved reports on this device yet. After you check symptoms in Report a problem, your receipt is saved here.',
            'इस डिवाइस पर अभी कोई सेव रिपोर्ट नहीं है। “परेशानी बताएँ” में लक्षण जाँचने के बाद रिपोर्ट यहाँ सहेजी जाएगी।'
          )}
        </p>
      ) : (
        <ul className="space-y-3">
          {reports.map((r) => {
            const adviceKey = r.receipt.overall_advice ?? (r.receipt.emergency_triggered ? 'emergency' : 'see_doctor_soon')
            const advice = ADVICE[adviceKey]
            const meds = r.receipt.resolved_medicines.map((m) => m.resolved_brand).join(', ')
            const syms = r.receipt.symptom_triage.map((s) => plainSymptom(s.meddra_pt)).join(', ')
            const savedAtLabel = new Date(r.savedAt).toLocaleString(locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
            return (
              <li key={r.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-block rounded-lg px-2.5 py-0.5 text-sm font-medium ${ADVICE_BADGE[advice.tone]}`}>
                        {advice.title}
                      </span>
                      <span className="font-mono text-sm text-slate-600">{r.receipt.report_id}</span>
                    </div>
                    {meds && <div className="font-semibold text-slate-900">{meds}</div>}
                    {syms && <div className="text-slate-700">{syms}</div>}
                    <div className="text-sm text-slate-600">
                      {tr('Saved', 'सेव')}: {savedAtLabel}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={() => onOpen(r)} className={btnGhost}>
                      <FileText className="h-4 w-4" aria-hidden="true" />
                      {tr('Open', 'खोलें')}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadJson(`${r.receipt.report_id}.json`, buildCaseRecord(r.receipt, r.context))}
                      title={tr('Download JSON record', 'JSON रिकॉर्ड डाउनलोड करें')}
                      className={btnGhost}
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(r.id)}
                      aria-label={tr(`Delete report ${r.receipt.report_id}`, `रिपोर्ट ${r.receipt.report_id} हटाएँ`)}
                      className="flex h-12 w-12 items-center justify-center rounded-xl text-slate-600 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="h-5 w-5" />
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
