// Pure client-side share text builders and WhatsApp/clipboard helpers (zero server calls).
// Never includes raw user free text (symptomPhrases) or PII.
import type {
  ConditionRiskAlert,
  DrugInteractionAlert,
  DuplicateIngredientAlert,
  InteractionSeverity,
  OverallAdvice,
  PatientVerdict,
  SafetyReceiptResponse,
  SaltComponent,
} from './api'
import type { HowOften, Profile } from './cabinet'
import {
  ADVICE_HI,
  INTERACTION_SEVERITY_HI,
  conditionHi,
  listWordsHi,
  plainSymptomHi,
  verdictLabelHi,
} from './i18n'
import { type Lang, getLang } from './lang'
import { isNativeApp, nativeShareText } from './native'
import { CONDITIONS, plainSymptomEn } from './plainLanguage'

const ADVICE_EN: Record<OverallAdvice, { title: string; action: string }> = {
  emergency: {
    title: 'Get medical help now',
    action: 'Call 112 or go to the nearest hospital. Take your medicines or their strips with you.',
  },
  see_doctor_today: {
    title: 'See a doctor today',
    action: 'Do not wait for it to pass on its own. Show the doctor this report.',
  },
  see_doctor_soon: {
    title: 'See a doctor in the next few days',
    action: 'This is not an emergency, but a doctor should look at it.',
  },
  monitor: {
    title: 'This is a known side effect',
    action: 'Keep an eye on it. See a doctor if it gets worse, lasts more than a few days, or new problems start.',
  },
}

const VERDICT_EN: Record<PatientVerdict, string> = {
  known: 'Common side effect',
  known_uncommon: 'Less common or rare side effect',
  known_unmeasured: 'Known side effect, how often not recorded',
  unexpected: 'Not expected',
  see_doctor: 'Needs a doctor',
  emergency: 'Emergency',
  unknown: 'Could not check',
}

const INTERACTION_SEVERITY_EN: Record<InteractionSeverity, string> = {
  avoid_or_urgent_doctor: 'Usually not taken together',
  use_with_doctor_guidance: 'Only with a doctor’s advice',
}

const HOW_OFTEN_TEXT: Record<HowOften, { en: string; hi: string }> = {
  once_daily: { en: 'Once a day', hi: 'दिन में एक बार' },
  twice_daily: { en: 'Twice a day', hi: 'दिन में दो बार' },
  thrice_daily: { en: 'Three times a day', hi: 'दिन में तीन बार' },
  when_needed: { en: 'Only when needed', hi: 'सिर्फ़ ज़रूरत पड़ने पर' },
  other: { en: 'Other', hi: 'अन्य' },
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const val = raw.trim()
    if (!val) continue
    const key = val.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(val)
  }
  return out
}

function listWordsForLang(items: string[], lang: Lang): string {
  if (lang === 'hi') return listWordsHi(items)
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function symptomForLang(pt: string, lang: Lang): string {
  const en = plainSymptomEn(pt)
  return lang === 'hi' ? plainSymptomHi(pt, en) : en
}

function verdictForLang(v: PatientVerdict | undefined, lang: Lang): string {
  if (lang === 'hi') return verdictLabelHi(v)
  return (v && VERDICT_EN[v]) || VERDICT_EN.unknown
}

function conditionForLang(code: ConditionRiskAlert['condition'], fallback: string, lang: Lang): string {
  if (lang === 'hi') return conditionHi(code, fallback)
  return CONDITIONS.find((c) => c.code === code)?.en ?? fallback
}

function formatSalts(salts: SaltComponent[]): string {
  const seen = new Set<string>()
  const parts: string[] = []
  for (const s of salts) {
    const name = s.display_name.trim()
    if (!name) continue
    const key = (s.canonical_inn || name).trim().toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const strength = s.strength?.trim()
    if (strength && !name.toLowerCase().includes(strength.toLowerCase())) {
      parts.push(`${name} ${strength}`)
    } else if (typeof s.strength_mg === 'number' && s.strength_mg > 0 && !name.includes(String(s.strength_mg))) {
      parts.push(`${name} ${s.strength_mg} mg`)
    } else {
      parts.push(name)
    }
  }
  return parts.join(', ')
}

function buildWarningLines(
  warnings: {
    interactions?: DrugInteractionAlert[]
    duplicates?: DuplicateIngredientAlert[]
    conditions?: ConditionRiskAlert[]
  },
  lang: Lang
): string[] {
  const lines: string[] = []

  for (const a of warnings.interactions ?? []) {
    const brands = listWordsForLang(dedupeStrings(a.brands), lang)
    const pair = `${listWordsForLang(dedupeStrings(a.salts_a), lang)} ${lang === 'hi' ? 'और' : 'and'} ${listWordsForLang(
      dedupeStrings(a.salts_b),
      lang
    )}`
    const badge = lang === 'hi' ? INTERACTION_SEVERITY_HI[a.severity].badge : INTERACTION_SEVERITY_EN[a.severity]
    lines.push(`- ${brands ? `${brands}: ` : ''}${pair} (${badge})`)
  }

  for (const d of warnings.duplicates ?? []) {
    const brands = listWordsForLang(dedupeStrings(d.brands), lang)
    const mg = d.combined_single_intake_mg
      ? lang === 'hi'
        ? ` (लगभग ${d.combined_single_intake_mg} mg)`
        : ` (~${d.combined_single_intake_mg} mg)`
      : ''
    lines.push(
      lang === 'hi'
        ? `- एक जैसी दवा: ${brands} दोनों में ${d.display_name}${mg}`
        : `- Duplicate ingredient: ${brands} both contain ${d.display_name}${mg}`
    )
  }

  for (const c of warnings.conditions ?? []) {
    const cond = conditionForLang(c.condition, c.condition_label, lang)
    const salts = listWordsForLang(dedupeStrings(c.salts), lang)
    lines.push(
      lang === 'hi'
        ? `- स्वास्थ्य स्थिति चेतावनी (${cond}): ${salts}`
        : `- Condition caution (${cond}): ${salts}`
    )
  }

  return lines
}

/** Concise plain-language summary of a safety receipt for sharing via WhatsApp or clipboard. */
export function buildReceiptShareText(receipt: SafetyReceiptResponse, lang: Lang = getLang()): string {
  const adviceKey: OverallAdvice = receipt.overall_advice ?? (receipt.emergency_triggered ? 'emergency' : 'see_doctor_soon')
  const advice = lang === 'hi' ? ADVICE_HI[adviceKey] : ADVICE_EN[adviceKey]

  const lines: string[] = [`VigilRx — ${advice.title}`, advice.action]

  const seenMeds = new Set<string>()
  const medItems: string[] = []
  for (const m of receipt.resolved_medicines) {
    const brand = (m.resolved_brand || m.query).trim()
    if (!brand) continue
    const key = brand.toLowerCase()
    if (seenMeds.has(key)) continue
    seenMeds.add(key)
    const saltText = formatSalts(m.salts)
    medItems.push(saltText ? `${brand} (${saltText})` : brand)
  }
  if (medItems.length > 0) {
    lines.push('')
    lines.push(lang === 'hi' ? `दवाइयाँ: ${medItems.join(', ')}` : `Medicines: ${medItems.join(', ')}`)
  }

  const seenPts = new Set<string>()
  const symptomLines: string[] = []
  for (const item of receipt.symptom_triage) {
    const key = item.meddra_pt.trim().toLowerCase()
    if (!key || seenPts.has(key)) continue
    seenPts.add(key)
    symptomLines.push(`- ${symptomForLang(item.meddra_pt, lang)} — ${verdictForLang(item.patient_verdict, lang)}`)
  }
  if (symptomLines.length > 0) {
    lines.push('')
    lines.push(lang === 'hi' ? 'लक्षण:' : 'Symptoms:')
    lines.push(...symptomLines)
  }

  const warningLines = buildWarningLines(
    {
      interactions: receipt.interaction_alerts,
      duplicates: receipt.duplicate_alerts,
      conditions: receipt.condition_alerts,
    },
    lang
  )
  if (warningLines.length > 0) {
    lines.push('')
    lines.push(lang === 'hi' ? 'चेतावनियाँ:' : 'Warnings:')
    lines.push(...warningLines)
  }

  lines.push('')
  lines.push(
    lang === 'hi'
      ? `रिपोर्ट आईडी: ${receipt.report_id}। यह कोई निदान (डायग्नोसिस) नहीं है।`
      : `Report ID: ${receipt.report_id}. This is not a diagnosis.`
  )

  return lines.join('\n')
}

/** Plain-language summary of a "My medicines" profile for sharing via WhatsApp or clipboard. */
export function buildCabinetShareText(
  profile: Profile,
  check: {
    duplicates: DuplicateIngredientAlert[]
    conditions: ConditionRiskAlert[]
    interactions: DrugInteractionAlert[]
  } | null,
  options?: { includeNickname?: boolean; lang?: Lang }
): string {
  const lang: Lang = options?.lang ?? getLang()
  const includeNickname = options?.includeNickname === true
  const nickname = includeNickname ? profile.nickname.trim() : ''

  const header =
    lang === 'hi'
      ? nickname
        ? `VigilRx — मेरी दवाइयाँ (${nickname})`
        : 'VigilRx — मेरी दवाइयाँ'
      : nickname
        ? `VigilRx — My medicines (${nickname})`
        : 'VigilRx — My medicines'

  const lines: string[] = [header]

  const currentMeds = profile.medicines.filter((m) => !m.stopped_on)
  lines.push('')
  lines.push(lang === 'hi' ? 'चालू दवाइयाँ:' : 'Current medicines:')
  if (currentMeds.length === 0) {
    lines.push(lang === 'hi' ? '- अभी कोई चालू दवा दर्ज नहीं है।' : '- No active medicines listed.')
  } else {
    for (const m of currentMeds) {
      const name = (m.resolved_brand || m.brand_input).trim()
      const salts = formatSalts(m.salts)
      const base = salts ? `${name} (${salts})` : name
      const freq = HOW_OFTEN_TEXT[m.how_often]?.[lang] ?? HOW_OFTEN_TEXT.other[lang]
      const dose = m.dose_text.trim()
      const schedule = dose ? `${dose}, ${freq}` : freq
      lines.push(`- ${base} — ${schedule}`)
    }
  }

  if (check) {
    const warningLines = buildWarningLines(
      {
        interactions: check.interactions,
        duplicates: check.duplicates,
        conditions: check.conditions,
      },
      lang
    )
    if (warningLines.length > 0) {
      lines.push('')
      lines.push(lang === 'hi' ? 'चेतावनियाँ:' : 'Active warnings:')
      lines.push(...warningLines)
    }
  }

  lines.push('')
  lines.push(
    lang === 'hi'
      ? 'यह जानकारी सिर्फ़ इसी डिवाइस पर सहेजी गई है। यह कोई प्रिस्क्रिप्शन या निदान (डायग्नोसिस) नहीं है।'
      : 'Saved only on this device. This is not a prescription or diagnosis.'
  )

  return lines.join('\n')
}

export function whatsappUrl(text: string): string {
  return 'https://wa.me/?text=' + encodeURIComponent(text)
}

export async function shareOrCopyText(
  text: string,
  title?: string
): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (isNativeApp()) {
    const res = await nativeShareText(title ?? 'VigilRx', text)
    if (res === 'shared' || res === 'cancelled') return res
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text })
      return 'shared'
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') return 'cancelled'
      // Fall through to clipboard fallback on non-abort share errors.
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return 'copied'
    } catch {
      // Fall through to execCommand fallback.
    }
  }

  if (typeof document !== 'undefined' && document.body) {
    let ta: HTMLTextAreaElement | null = null
    try {
      ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      ta.style.top = '0'
      document.body.appendChild(ta)
      ta.select()
      ta.setSelectionRange(0, ta.value.length)
      const ok = document.execCommand('copy')
      return ok ? 'copied' : 'failed'
    } catch {
      return 'failed'
    } finally {
      ta?.remove()
    }
  }

  return 'failed'
}
