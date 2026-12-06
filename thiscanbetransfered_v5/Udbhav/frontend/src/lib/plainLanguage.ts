// Everyday words for what the app shows patients. Medical terms stay in the doctor view.
import type { ConditionCode, OverallAdvice, PatientVerdict, SymptomTriageItem } from './api'

// Standard medical term (MedDRA) -> everyday words. Anything missing falls back to the term itself.
const PLAIN_SYMPTOM: Record<string, string> = {
  dyspepsia: 'Acidity or burning in the stomach',
  'abdominal pain': 'Stomach pain',
  'abdominal pain upper': 'Pain in the upper stomach',
  'abdominal discomfort': 'Stomach discomfort',
  nausea: 'Feeling like vomiting',
  vomiting: 'Vomiting',
  diarrhoea: 'Loose motions',
  constipation: 'Constipation',
  flatulence: 'Gas',
  'decreased appetite': 'Loss of appetite',
  melaena: 'Black stools',
  haematemesis: 'Vomiting blood',
  haematochezia: 'Blood in stools',
  'gastrointestinal haemorrhage': 'Bleeding in the stomach or gut',
  headache: 'Headache',
  dizziness: 'Dizziness',
  vertigo: 'Room spinning',
  somnolence: 'Feeling sleepy',
  insomnia: 'Trouble sleeping',
  fatigue: 'Tiredness',
  asthenia: 'Weakness',
  pyrexia: 'Fever',
  rash: 'Rash',
  pruritus: 'Itching',
  urticaria: 'Hives (itchy raised patches)',
  alopecia: 'Hair loss',
  hyperhidrosis: 'Heavy sweating',
  dysgeusia: 'Change in taste',
  'dry mouth': 'Dry mouth',
  'mouth ulceration': 'Mouth ulcers',
  stomatitis: 'Sore mouth',
  myalgia: 'Muscle pain',
  arthralgia: 'Joint pain',
  'muscle spasms': 'Cramps',
  'back pain': 'Back pain',
  tremor: 'Shaking hands',
  paraesthesia: 'Tingling',
  hypoaesthesia: 'Numbness',
  palpitations: 'Fast or pounding heartbeat',
  'chest pain': 'Chest pain',
  dyspnoea: 'Difficulty breathing',
  wheezing: 'Wheezing',
  cough: 'Cough',
  'oedema peripheral': 'Swelling of the feet or legs',
  'periorbital oedema': 'Swelling around the eyes',
  'face oedema': 'Swelling of the face',
  'swelling face': 'Swelling of the face',
  'lip swelling': 'Swelling of the lips',
  angioedema: 'Swelling of the face, lips or throat',
  syncope: 'Fainting',
  'orthostatic hypotension': 'Dizziness on standing up',
  hypoglycaemia: 'Low blood sugar',
  jaundice: 'Yellow eyes or skin',
  'vision blurred': 'Blurred vision',
  photopsia: 'Flashes of light in the eyes',
  tinnitus: 'Ringing in the ears',
  anxiety: 'Anxiety',
}

export function plainSymptom(pt: string): string {
  return PLAIN_SYMPTOM[pt.trim().toLowerCase()] ?? pt
}

export function listWords(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

// Past illnesses: English + Hindi so people can recognise the word they use.
export const CONDITIONS: { code: ConditionCode; en: string; hi: string }[] = [
  { code: 'stomach_ulcer', en: 'Stomach ulcer or stomach bleeding', hi: 'पेट का अल्सर / पेट से खून' },
  { code: 'kidney_disease', en: 'Kidney disease', hi: 'किडनी (गुर्दे) की बीमारी' },
  { code: 'liver_disease', en: 'Liver disease', hi: 'लिवर (जिगर) की बीमारी' },
  { code: 'asthma', en: 'Asthma', hi: 'दमा' },
  { code: 'heart_disease', en: 'Heart disease', hi: 'दिल की बीमारी' },
  { code: 'pregnancy', en: 'Pregnant now', hi: 'गर्भवती' },
]

export function conditionName(code: ConditionCode): string {
  return CONDITIONS.find((c) => c.code === code)?.en.toLowerCase() ?? code
}

export type Tone = 'red' | 'orange' | 'yellow' | 'green' | 'grey'

// The overall answer to "what should I do now?"
export const ADVICE: Record<OverallAdvice, { title: string; action: string; tone: Tone }> = {
  emergency: {
    title: 'Get medical help now',
    action: 'Call 112 or go to the nearest hospital. Take your medicines or their strips with you.',
    tone: 'red',
  },
  see_doctor_today: {
    title: 'See a doctor today',
    action: 'Do not wait for it to pass on its own. Show the doctor this report.',
    tone: 'orange',
  },
  see_doctor_soon: {
    title: 'See a doctor in the next few days',
    action: 'This is not an emergency, but a doctor should look at it.',
    tone: 'yellow',
  },
  monitor: {
    title: 'This is a known side effect',
    action:
      'Keep an eye on it. See a doctor if it gets worse, lasts more than a few days, or new problems start.',
    tone: 'green',
  },
}

// Where each symptom sits compared with what is expected for these medicines, mildest first.
export const VERDICT_SCALE: { id: PatientVerdict; label: string; tone: Tone }[] = [
  { id: 'known', label: 'Common side effect', tone: 'green' },
  { id: 'known_uncommon', label: 'Less common or rare side effect', tone: 'yellow' },
  { id: 'unexpected', label: 'Not expected', tone: 'orange' },
  { id: 'see_doctor', label: 'Needs a doctor', tone: 'orange' },
  { id: 'emergency', label: 'Emergency', tone: 'red' },
]

const HOW_COMMON_TEXT: Record<string, string> = {
  'very common': 'more than 1 in 10 people who take it',
  common: 'between 1 and 10 in every 100 people who take it',
  uncommon: 'between 1 and 10 in every 1,000 people who take it',
  rare: 'fewer than 1 in 1,000 people who take it',
  'very rare': 'fewer than 1 in 10,000 people who take it',
}

/** Position on the scale; a listed side effect with no recorded rate sits with the less common ones. */
export function scaleIndex(v: PatientVerdict | undefined): number {
  return VERDICT_SCALE.findIndex((s) => s.id === (v === 'known_unmeasured' ? 'known_uncommon' : v))
}

export function verdictLabel(v: PatientVerdict | undefined): string {
  if (!v || v === 'unknown') return 'Could not check'
  if (v === 'known_unmeasured') return 'Known side effect, how often not recorded'
  return VERDICT_SCALE.find((s) => s.id === v)?.label ?? 'Could not check'
}

/** One or two plain sentences explaining a symptom's verdict. */
export function verdictExplanation(item: SymptomTriageItem, medicineNames: string[]): string {
  const meds = item.attributable_salts.length ? item.attributable_salts : medicineNames
  const medText = listWords(meds)
  const freqRate = item.how_common ? HOW_COMMON_TEXT[item.how_common] : undefined
  // Name the medicine the rate belongs to when several are involved.
  const source = item.comparisons.find(
    (c) => c.sider_matched && item.how_common && c.sider_frequency?.toLowerCase().startsWith(item.how_common)
  )
  const freq =
    freqRate && meds.length > 1 && source
      ? `${freqRate.replace(' who take it', '')} who take ${source.display_salt.toLowerCase()}`
      : freqRate
  // "Its label calls it Syncope": shown whenever the match is only through a related term.
  const listedAs = item.listed_as ? ` Its label lists it as “${item.listed_as.toLowerCase()}”.` : ''
  const warning = item.label_warning ? splitLabelWarning(item.label_warning) : null
  switch (item.patient_verdict) {
    case 'emergency':
      return `This can be a sign of a serious reaction. Get medical help now.${listedAs}`
    case 'see_doctor':
      if (warning)
        return `The label of ${warning.medicine.toLowerCase()} says: “${warning.text}” See a doctor${
          item.label_warning_urgent ? ' today' : ''
        } and show them this report.`
      if (item.condition_risk_basis)
        return `This can be a side effect of ${medText}. Because of your past illness, a doctor needs to check it.`
      return 'This can be a serious reaction and should be checked by a doctor.'
    case 'known':
      return freq
        ? `A known side effect of ${medText}. It happens in ${freq}.${listedAs}`
        : `A known side effect of ${medText}.${listedAs}`
    case 'known_uncommon':
      if (item.how_common === 'postmarketing')
        return `Listed for ${medText} only from reports after it went on sale. That usually means it is rare; how often it happens is not known.${listedAs}`
      return freq
        ? `A known but less common side effect of ${medText}. It happens in ${freq}.${listedAs}`
        : `A known but less common side effect of ${medText}.${listedAs}`
    case 'known_unmeasured':
      return `Listed as a side effect of ${medText}, but the sources do not say how often it happens.${listedAs}`
    case 'unexpected':
      return `This is not a listed side effect of ${medText}. It may still be caused by the medicine, or by something else, so tell your doctor.`
    default:
      return 'We could not check this medicine against our references, so we cannot say whether this is expected.'
  }
}

/** "Paracetamol: ...stop use and seek medical help right away." -> medicine + cleaned label text. */
export function splitLabelWarning(w: string): { medicine: string; text: string } {
  const i = w.indexOf(':')
  const medicine = i > 0 ? w.slice(0, i) : 'this medicine'
  let text = (i > 0 ? w.slice(i + 1) : w).trim().replace(/^\.\.\./, '').replace(/\.\.\.$/, '').trim()
  // Start at a sentence or clause the reader can follow ("If a skin reaction occurs, ...").
  const start = text.search(/\b(if|stop|discontinue|seek|get|call)\b/i)
  if (start > 0) text = text.slice(start)
  text = text.charAt(0).toUpperCase() + text.slice(1)
  if (!/[.!]$/.test(text)) text += '…'
  return { medicine, text }
}

export const ROLE_LABEL = {
  suspected: 'I think this caused it',
  concomitant: 'Also taking',
  previous: 'Stopped before this started',
} as const
