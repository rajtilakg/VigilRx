// Everyday words for what the app shows patients, in the chosen language (EN | हिंदी).
// Medicine and chemical names always stay as printed on the pack.
import type { ConditionCode, OverallAdvice, PatientVerdict, SymptomTriageItem } from './api'
import { getLang, tr } from './lang'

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
  rhinorrhoea: 'Runny nose',
  'nasal congestion': 'Blocked or stuffy nose',
  sneezing: 'Sneezing',
  'oropharyngeal pain': 'Sore throat',
  'throat irritation': 'Throat irritation',
  nasopharyngitis: 'Common cold',
  rhinitis: 'Runny or irritated nose',
  'cold sweat': 'Cold sweat',
  epistaxis: 'Nosebleed',
  'ear pain': 'Ear pain',
  'abdominal distension': 'Bloating',
  chills: 'Chills / shivering',
  convulsion: 'Seizure / fits',
  'body temperature increased': 'Fever',
  hyperpyrexia: 'High fever',
  pain: 'Pain',
}

// Everyday Hindi for the common standard terms. Anything missing falls back to the English words.
export const SYMPTOM_HI: Record<string, string> = {
  dyspepsia: 'पेट में जलन या एसिडिटी',
  'abdominal pain': 'पेट दर्द',
  'abdominal pain upper': 'पेट के ऊपरी हिस्से में दर्द',
  'abdominal discomfort': 'पेट में बेचैनी',
  nausea: 'जी मिचलाना',
  vomiting: 'उल्टी',
  diarrhoea: 'दस्त (लूज़ मोशन)',
  constipation: 'कब्ज़',
  flatulence: 'गैस',
  'decreased appetite': 'भूख न लगना',
  melaena: 'काला मल',
  haematemesis: 'खून की उल्टी',
  haematochezia: 'मल में खून',
  'gastrointestinal haemorrhage': 'पेट या आँतों से खून आना',
  headache: 'सिरदर्द',
  dizziness: 'चक्कर आना',
  vertigo: 'सिर घूमना',
  somnolence: 'नींद या सुस्ती आना',
  insomnia: 'नींद न आना',
  fatigue: 'थकान',
  asthenia: 'कमज़ोरी',
  pyrexia: 'बुखार',
  rash: 'चकत्ते (रैश)',
  pruritus: 'खुजली',
  urticaria: 'पित्ती (खुजली वाले उभरे दाने)',
  alopecia: 'बाल झड़ना',
  hyperhidrosis: 'बहुत पसीना आना',
  dysgeusia: 'मुँह का स्वाद बदलना',
  'dry mouth': 'मुँह सूखना',
  'mouth ulceration': 'मुँह में छाले',
  stomatitis: 'मुँह में सूजन या दर्द',
  myalgia: 'मांसपेशियों में दर्द',
  arthralgia: 'जोड़ों में दर्द',
  'muscle spasms': 'ऐंठन',
  'back pain': 'कमर दर्द',
  tremor: 'हाथ काँपना',
  paraesthesia: 'झुनझुनी',
  hypoaesthesia: 'सुन्नपन',
  palpitations: 'दिल की धड़कन तेज़ होना',
  'chest pain': 'सीने में दर्द',
  dyspnoea: 'साँस लेने में तकलीफ़',
  wheezing: 'साँस में सीटी जैसी आवाज़',
  cough: 'खाँसी',
  'oedema peripheral': 'पैरों में सूजन',
  'periorbital oedema': 'आँखों के आसपास सूजन',
  'face oedema': 'चेहरे पर सूजन',
  'swelling face': 'चेहरे पर सूजन',
  'lip swelling': 'होंठों पर सूजन',
  angioedema: 'चेहरे, होंठ या गले में सूजन',
  syncope: 'बेहोशी',
  'orthostatic hypotension': 'खड़े होने पर चक्कर',
  hypoglycaemia: 'शुगर कम होना',
  jaundice: 'आँखें या त्वचा पीली होना',
  'vision blurred': 'धुंधला दिखना',
  photopsia: 'आँखों में रोशनी की चमक दिखना',
  tinnitus: 'कान में घंटी जैसी आवाज़',
  anxiety: 'घबराहट',
  'abdominal pain lower': 'पेट के निचले हिस्से में दर्द',
  'abdominal distension': 'पेट फूलना',
  'gastric haemorrhage': 'पेट से खून आना',
  gastritis: 'पेट में सूजन (गैस्ट्राइटिस)',
  'gastrooesophageal reflux disease': 'खट्टी डकार और सीने में जलन',
  'peptic ulcer': 'पेट का अल्सर',
  'gastric ulcer': 'पेट का अल्सर',
  sedation: 'बहुत ज़्यादा नींद आना',
  malaise: 'तबीयत ठीक न लगना',
  chills: 'ठंड लगकर काँपना',
  erythema: 'त्वचा लाल होना',
  'photosensitivity reaction': 'धूप से त्वचा पर रिएक्शन',
  blister: 'छाले',
  'muscular weakness': 'मांसपेशियों में कमज़ोरी',
  tachycardia: 'तेज़ धड़कन',
  bradycardia: 'धीमी धड़कन',
  'chest discomfort': 'सीने में बेचैनी',
  bronchospasm: 'साँस की नली सिकुड़ना',
  asthma: 'दमा',
  'respiratory tract congestion': 'छाती या नाक में जकड़न',
  'nasal congestion': 'नाक बंद होना',
  rhinorrhoea: 'नाक बहना',
  'throat irritation': 'गले में ख़राश',
  dysphagia: 'निगलने में दिक़्क़त',
  oedema: 'सूजन',
  'fluid retention': 'शरीर में पानी रुकना',
  'weight increased': 'वज़न बढ़ना',
  'loss of consciousness': 'होश खो देना',
  fall: 'गिर जाना',
  hypotension: 'बीपी कम होना',
  hypertension: 'बीपी बढ़ना',
  hyperglycaemia: 'शुगर बढ़ना',
  hepatitis: 'लिवर में सूजन',
  agitation: 'बेचैनी',
  'confusional state': 'उलझन (भ्रम)',
  depression: 'उदासी (डिप्रेशन)',
  hallucination: 'ऐसी चीज़ें दिखना या सुनना जो हैं नहीं',
  seizure: 'दौरा (झटके आना)',
  convulsion: 'दौरा (झटके आना)',
  haematuria: 'पेशाब में खून',
  epistaxis: 'नाक से खून आना',
  'gingival bleeding': 'मसूड़ों से खून आना',
  contusion: 'नीला निशान',
  haemorrhage: 'खून बहना',
  oliguria: 'पेशाब कम आना',
  'renal failure': 'किडनी फ़ेल होना',
  'renal impairment': 'किडनी कमज़ोर होना',
  hypersensitivity: 'एलर्जी',
  'anaphylactic reaction': 'गंभीर एलर्जी (एनाफ़ाइलैक्सिस)',
  shock: 'शॉक (बीपी बहुत गिरना)',
  'vaginal haemorrhage': 'योनि से खून आना',
  'lactic acidosis': 'खून में अम्ल बढ़ना (lactic acidosis)',
}

/** The everyday English name of a standard symptom term, whatever the language. */
export function plainSymptomEn(pt: string): string {
  return PLAIN_SYMPTOM[pt.trim().toLowerCase()] ?? pt
}

/** The everyday name of a standard symptom term in the chosen language. */
export function plainSymptom(pt: string): string {
  const en = plainSymptomEn(pt)
  return getLang() === 'hi' ? SYMPTOM_HI[pt.trim().toLowerCase()] ?? en : en
}

/** "a, b and c" / "a, b और c" */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} ${tr('and', 'और')} ${items[items.length - 1]}`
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

/** A past illness inside a sentence (lower-case in English). */
export function conditionName(code: ConditionCode): string {
  const c = CONDITIONS.find((x) => x.code === code)
  if (!c) return code
  return getLang() === 'hi' ? c.hi : c.en.toLowerCase()
}

/** A past illness as a label. */
export function conditionLabel(code: ConditionCode): string {
  const c = CONDITIONS.find((x) => x.code === code)
  return c ? tr(c.en, c.hi) : code
}

export type Tone = 'red' | 'orange' | 'yellow' | 'green' | 'grey'

// The overall answer to "what should I do now?" Getters: read in the chosen language.
export const ADVICE: Record<OverallAdvice, { title: string; action: string; tone: Tone }> = {
  get emergency() {
    return {
      title: tr('Get medical help now', 'अभी डॉक्टरी मदद लें'),
      action: tr(
        'Call 112 or go to the nearest hospital. Take your medicines or their strips with you.',
        '112 पर कॉल करें या सबसे पास के अस्पताल जाएँ। अपनी दवाइयाँ या उनकी पत्ती (स्ट्रिप) साथ ले जाएँ।'
      ),
      tone: 'red' as Tone,
    }
  },
  get see_doctor_today() {
    return {
      title: tr('See a doctor today', 'आज ही डॉक्टर को दिखाएँ'),
      action: tr(
        'Do not wait for it to pass on its own. Show the doctor this report.',
        'इसके अपने-आप ठीक होने का इंतज़ार न करें। डॉक्टर को यह रिपोर्ट दिखाएँ।'
      ),
      tone: 'orange' as Tone,
    }
  },
  get see_doctor_soon() {
    return {
      title: tr('See a doctor in the next few days', 'अगले कुछ दिनों में डॉक्टर को दिखाएँ'),
      action: tr('This is not an emergency, but a doctor should look at it.', 'यह इमरजेंसी नहीं है, लेकिन डॉक्टर को इसे देखना चाहिए।'),
      tone: 'yellow' as Tone,
    }
  },
  get monitor() {
    return {
      title: tr('This is a known side effect', 'यह एक जाना-पहचाना साइड इफ़ेक्ट है'),
      action: tr(
        'Keep an eye on it. See a doctor if it gets worse, lasts more than a few days, or new problems start.',
        'इस पर नज़र रखें। अगर यह बढ़े, कुछ दिनों से ज़्यादा रहे, या कोई नई परेशानी शुरू हो, तो डॉक्टर को दिखाएँ।'
      ),
      tone: 'green' as Tone,
    }
  },
}

const VERDICT_WORDS: Record<string, [string, string]> = {
  known: ['Common side effect', 'आम साइड इफ़ेक्ट'],
  known_uncommon: ['Less common or rare side effect', 'कम होने वाला या दुर्लभ साइड इफ़ेक्ट'],
  known_unmeasured: ['Known side effect, how often not recorded', 'जाना-पहचाना साइड इफ़ेक्ट, कितनी बार होता है यह दर्ज नहीं'],
  unexpected: ['Not expected', 'आम तौर पर नहीं होता'],
  see_doctor: ['Needs a doctor', 'डॉक्टर को दिखाना ज़रूरी'],
  emergency: ['Emergency', 'इमरजेंसी'],
}

// Where each symptom sits compared with what is expected for these medicines, mildest first.
export const VERDICT_SCALE: { id: PatientVerdict; label: string; tone: Tone }[] = (
  [
    ['known', 'green'],
    ['known_uncommon', 'yellow'],
    ['unexpected', 'orange'],
    ['see_doctor', 'orange'],
    ['emergency', 'red'],
  ] as [PatientVerdict, Tone][]
).map(([id, tone]) => ({
  id,
  tone,
  get label() {
    return verdictLabel(id)
  },
}))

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
  const w = v ? VERDICT_WORDS[v] : undefined
  return w ? tr(w[0], w[1]) : tr('Could not check', 'जाँच नहीं हो सकी')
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
      if (item.interaction_risk_basis)
        return `This can be a warning sign of taking two of these medicines together. A doctor needs to check it.`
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
      if (item.listed_as)
        return `Not listed under this exact name for ${medText}. Its label lists a related problem, “${item.listed_as.toLowerCase()}”, so we cannot say how often this happens. If it is new or getting worse, tell your doctor.`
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

// What each medicine role means, in the person's words (getters: read in the chosen language).
export const ROLE_LABEL: Record<'suspected' | 'concomitant' | 'previous', string> = {
  get suspected() {
    return tr('I think this caused it', 'मुझे लगता है इसी से हुआ')
  },
  get concomitant() {
    return tr('Also taking', 'साथ में यह भी ले रहे थे')
  },
  get previous() {
    return tr('Stopped before this started', 'परेशानी शुरू होने से पहले बंद कर दी थी')
  },
}

/** Age band as words: "26 to 45 years" / "26 से 45 साल". */
export function ageBandLabel(band: string): string {
  if (band === '65+') return tr('65 or older', '65 या ज़्यादा')
  if (band === '0-12') return tr('Under 13', '13 से कम')
  const [a, b] = band.split('-')
  return b ? tr(`${a} to ${b} years`, `${a} से ${b} साल`) : band
}
