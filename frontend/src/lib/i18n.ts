// Hand-written Hindi sentences for the result card, filled from templates (no AI, no server call).
import type { ConditionCode, OverallAdvice, PatientVerdict, SafetyReceiptResponse, SymptomTriageItem } from './api'
import { CONDITIONS, SYMPTOM_HI, splitLabelWarning } from './plainLanguage'

export { type Lang, setLang, useLang } from './lang'

/** "a, b और c" */
export function listWordsHi(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} और ${items[items.length - 1]}`
}

export function plainSymptomHi(pt: string, english: string): string {
  return SYMPTOM_HI[pt.trim().toLowerCase()] ?? english
}

export function conditionHi(code: ConditionCode, fallback: string): string {
  return CONDITIONS.find((c) => c.code === code)?.hi ?? fallback
}

export const ADVICE_HI: Record<OverallAdvice, { title: string; action: string }> = {
  emergency: {
    title: 'अभी डॉक्टरी मदद लें',
    action: '112 पर कॉल करें या सबसे पास के अस्पताल जाएँ। अपनी दवाइयाँ या उनकी पत्ती (स्ट्रिप) साथ ले जाएँ।',
  },
  see_doctor_today: {
    title: 'आज ही डॉक्टर को दिखाएँ',
    action: 'इसके अपने-आप ठीक होने का इंतज़ार न करें। डॉक्टर को यह रिपोर्ट दिखाएँ।',
  },
  see_doctor_soon: {
    title: 'अगले कुछ दिनों में डॉक्टर को दिखाएँ',
    action: 'यह इमरजेंसी नहीं है, लेकिन डॉक्टर को इसे देखना चाहिए।',
  },
  monitor: {
    title: 'यह एक जाना-पहचाना साइड इफ़ेक्ट है',
    action: 'इस पर नज़र रखें। अगर यह बढ़े, कुछ दिनों से ज़्यादा रहे, या कोई नई परेशानी शुरू हो, तो डॉक्टर को दिखाएँ।',
  },
}

const VERDICT_HI: Record<string, string> = {
  known: 'आम साइड इफ़ेक्ट',
  known_uncommon: 'कम होने वाला या दुर्लभ साइड इफ़ेक्ट',
  known_unmeasured: 'जाना-पहचाना साइड इफ़ेक्ट, कितनी बार होता है यह दर्ज नहीं',
  unexpected: 'आम तौर पर नहीं होता',
  see_doctor: 'डॉक्टर को दिखाना ज़रूरी',
  emergency: 'इमरजेंसी',
}

export function verdictLabelHi(v: PatientVerdict | undefined): string {
  return (v && VERDICT_HI[v]) || 'जाँच नहीं हो सकी'
}

const HOW_COMMON_HI: Record<string, string> = {
  'very common': 'लेने वाले हर 10 में से 1 से ज़्यादा लोगों को',
  common: 'लेने वाले हर 100 में से 1 से 10 लोगों को',
  uncommon: 'लेने वाले हर 1,000 में से 1 से 10 लोगों को',
  rare: 'लेने वाले हर 1,000 में से 1 से कम लोगों को',
  'very rare': 'लेने वाले हर 10,000 में से 1 से कम लोगों को',
}

/** Same decisions as verdictExplanation, in Hindi. Medicine names stay as printed (English). */
export function verdictExplanationHi(item: SymptomTriageItem, medicineNames: string[]): string {
  const meds = listWordsHi(item.attributable_salts.length ? item.attributable_salts : medicineNames)
  const freq = item.how_common ? HOW_COMMON_HI[item.how_common] : undefined
  switch (item.patient_verdict) {
    case 'emergency':
      return 'यह किसी गंभीर रिएक्शन का संकेत हो सकता है। अभी डॉक्टरी मदद लें।'
    case 'see_doctor':
      if (item.label_warning) {
        const w = splitLabelWarning(item.label_warning)
        return `${w.medicine} के लेबल पर लिखा है कि ऐसा हो तो डॉक्टरी सलाह लें। डॉक्टर को${
          item.label_warning_urgent ? ' आज ही' : ''
        } दिखाएँ और यह रिपोर्ट दिखाएँ।`
      }
      if (item.condition_risk_basis)
        return `यह ${meds} का साइड इफ़ेक्ट हो सकता है। आपकी पुरानी बीमारी की वजह से डॉक्टर को इसे जाँचना ज़रूरी है।`
      if (item.interaction_risk_basis)
        return 'यह इनमें से दो दवाओं को साथ लेने की चेतावनी का संकेत हो सकता है। डॉक्टर को इसे जाँचना ज़रूरी है।'
      return 'यह गंभीर रिएक्शन हो सकता है, इसे डॉक्टर से जँचवाएँ।'
    case 'known':
      return `यह ${meds} का जाना-पहचाना साइड इफ़ेक्ट है।${freq ? ` यह ${freq} होता है।` : ''}`
    case 'known_uncommon':
      if (item.how_common === 'postmarketing')
        return `${meds} के लिए यह सिर्फ़ बाज़ार में आने के बाद की रिपोर्टों में दर्ज है। आम तौर पर इसका मतलब है कि यह दुर्लभ है; कितनी बार होता है, यह पता नहीं।`
      return `यह ${meds} का जाना-पहचाना, लेकिन कम होने वाला साइड इफ़ेक्ट है।${freq ? ` यह ${freq} होता है।` : ''}`
    case 'known_unmeasured':
      if (item.listed_as)
        return `${meds} के लिए ठीक यही परेशानी दर्ज नहीं है। लेबल पर इससे मिलती-जुलती परेशानी “${item.listed_as}” दर्ज है, इसलिए यह कितनी बार होता है, हम नहीं कह सकते। यह नया हो या बढ़ रहा हो तो डॉक्टर को बताएँ।`
      return `यह ${meds} के साइड इफ़ेक्ट में दर्ज है, लेकिन यह कितनी बार होता है, यह स्रोतों में नहीं लिखा।`
    case 'unexpected':
      return `यह ${meds} का दर्ज साइड इफ़ेक्ट नहीं है। फिर भी यह दवा से या किसी और वजह से हो सकता है, इसलिए डॉक्टर को बताएँ।`
    default:
      return 'हम इस दवा को अपने स्रोतों से नहीं मिला सके, इसलिए नहीं कह सकते कि यह उम्मीद के मुताबिक है या नहीं।'
  }
}

/** Same reasons as patientReasons() in the receipt, in Hindi. */
export function patientReasonsHi(receipt: SafetyReceiptResponse, symptom: (pt: string) => string): string[] {
  const reasons: string[] = []
  const triage = receipt.symptom_triage
  const pairHi = (a: { salts_a: string[]; salts_b: string[] }) => `${listWordsHi(a.salts_a)} और ${listWordsHi(a.salts_b)}`
  for (const t of triage.filter((x) => x.patient_verdict === 'emergency')) {
    reasons.push(`${symptom(t.meddra_pt)} किसी गंभीर रिएक्शन का संकेत हो सकता है।`)
  }
  for (const a of receipt.condition_alerts ?? []) {
    const cond = conditionHi(a.condition, a.condition_label)
    if (a.matched_pts.length) {
      reasons.push(
        `आपको पहले ${cond} रहा है। ${listWordsHi(a.salts)} के साथ ${listWordsHi(
          a.matched_pts.map(symptom)
        )} शुरुआती चेतावनी हो सकती है।`
      )
    } else {
      reasons.push(`${cond} वाले लोगों को ${listWordsHi(a.salts)} आम तौर पर नहीं दी जाती, या सावधानी से दी जाती है।`)
    }
  }
  for (const a of receipt.interaction_alerts ?? []) {
    if (a.matched_pts.length) {
      reasons.push(
        `आप ${pairHi(a)} साथ ले रहे हैं। ${listWordsHi(a.matched_pts.map(symptom))} इस जोड़ी की चेतावनी का संकेत हो सकता है।`
      )
    } else if (a.severity === 'avoid_or_urgent_doctor') {
      reasons.push(`${pairHi(a)} को साथ लेने से आम तौर पर बचा जाता है।`)
    } else {
      reasons.push(`${pairHi(a)} को सिर्फ़ डॉक्टर की सलाह से साथ लेना चाहिए।`)
    }
  }
  for (const t of triage.filter(
    (x) => x.patient_verdict === 'see_doctor' && !x.condition_risk_basis && !x.interaction_risk_basis
  )) {
    if (t.label_warning) {
      const w = splitLabelWarning(t.label_warning)
      reasons.push(`${w.medicine} के लेबल पर लिखा है कि ${symptom(t.meddra_pt)} हो तो डॉक्टरी सलाह लें।`)
    } else {
      reasons.push(`${symptom(t.meddra_pt)} गंभीर हो सकता है, इसे जँचवाना चाहिए।`)
    }
  }
  const unexpected = triage.filter((x) => x.patient_verdict === 'unexpected')
  if (unexpected.length) {
    reasons.push(`${listWordsHi(unexpected.map((t) => symptom(t.meddra_pt)))} इन दवाओं का आम साइड इफ़ेक्ट नहीं है।`)
  }
  for (const d of receipt.duplicate_alerts) {
    reasons.push(`${listWordsHi(d.brands)} दोनों में ${d.display_name.toLowerCase()} है, इसलिए यह दवा ज़्यादा हो सकती है।`)
  }
  if (receipt.report_serious_outcome === 'yes') reasons.push('इसके लिए आपको अस्पताल या इमरजेंसी में इलाज की ज़रूरत पड़ी।')
  if (triage.some((t) => t.patient_intensity === 'severe')) reasons.push('आपने बताया कि परेशानी गंभीर है।')
  return reasons
}

/** Fixed labels of the patient view. */
export const PATIENT_TEXT = {
  en: {
    forMe: 'For me',
    call112: 'Call 112',
    why: 'Why we say this',
    conditionHeading: (cond: string) => `Because you have had ${cond}`,
    talkBeforeMore: (salts: string) => `Talk to a doctor before you take more ${salts}.`,
    goNow: 'Go to a hospital at once if you notice:',
    interactionHeading: (brands: string, pair: string) => `${brands}: ${pair} together`,
    getHelpQuickly: 'Get medical help quickly if you notice:',
    duplicateHeading: (brands: string) => `${brands} contain the same medicine`,
    duplicateBody: (salt: string, mg?: number | null) =>
      `Both contain ${salt}. Taking them together can mean taking too much of it${
        mg ? ` (about ${mg} mg in one go)` : ''
      }. Ask a doctor or pharmacist before taking them together.`,
    symptomsHeading: 'Your symptoms compared with what is expected',
    symptomsSub: (meds: string) => `We checked each symptom against the known side effects of ${meds}.`,
    youSaid: 'You said',
    scaleEnds: ['Expected', 'Not expected', 'Urgent'],
    goodToKnow: 'Good to know',
    tips: [
      'Do not stop a medicine your doctor prescribed without asking them first.',
      'Keep the medicine strip or box. It helps the doctor see exactly what you took.',
    ],
    visitingDoctor: ['Visiting a doctor? Open', 'and show them the screen, or print it.'],
    disclaimer: (id: string) =>
      `Report number ${id}. We did not save your name, phone number, or what you typed or said. This is not a diagnosis.`,
    englishNote: '',
  },
  hi: {
    forMe: 'मेरे लिए',
    call112: '112 पर कॉल करें',
    why: 'हम ऐसा क्यों कह रहे हैं',
    conditionHeading: (cond: string) => `क्योंकि आपको पहले ${cond} रहा है`,
    talkBeforeMore: (salts: string) => `${salts} और लेने से पहले डॉक्टर से बात करें।`,
    goNow: 'इनमें से कुछ भी दिखे तो तुरंत अस्पताल जाएँ:',
    interactionHeading: (brands: string, pair: string) => `${brands}: ${pair} एक साथ`,
    getHelpQuickly: 'इनमें से कुछ भी दिखे तो जल्दी डॉक्टरी मदद लें:',
    duplicateHeading: (brands: string) => `${brands} में एक ही दवा है`,
    duplicateBody: (salt: string, mg?: number | null) =>
      `दोनों में ${salt} है। इन्हें साथ लेने से यह दवा ज़रूरत से ज़्यादा हो सकती है${
        mg ? ` (एक बार में लगभग ${mg} mg)` : ''
      }। साथ लेने से पहले डॉक्टर या फ़ार्मासिस्ट से पूछें।`,
    symptomsHeading: 'आपके लक्षण, उम्मीद के मुकाबले',
    symptomsSub: (meds: string) => `हमने हर लक्षण को ${meds} के जाने-पहचाने साइड इफ़ेक्ट से मिलाकर देखा।`,
    youSaid: 'आपने कहा',
    scaleEnds: ['उम्मीद के मुताबिक', 'उम्मीद से अलग', 'तुरंत'],
    goodToKnow: 'काम की बातें',
    tips: [
      'डॉक्टर की लिखी दवा उनसे पूछे बिना बंद न करें।',
      'दवा की पत्ती या डिब्बा संभालकर रखें। इससे डॉक्टर ठीक-ठीक देख पाएँगे कि आपने क्या लिया।',
    ],
    visitingDoctor: ['डॉक्टर के पास जा रहे हैं?', 'खोलें और उन्हें स्क्रीन दिखाएँ, या प्रिंट करें।'],
    disclaimer: (id: string) =>
      `रिपोर्ट नंबर ${id}। हमने आपका नाम, फ़ोन नंबर, या आपने जो लिखा या बोला, वह सेव नहीं किया। यह कोई निदान (डायग्नोसिस) नहीं है।`,
    englishNote: 'दवाओं और उनकी सामग्री के नाम वैसे ही लिखे हैं जैसे पैक पर छपे होते हैं।',
  },
} as const

/** Hindi for the two interaction tiers (badge + advice). */
export const INTERACTION_SEVERITY_HI = {
  avoid_or_urgent_doctor: {
    badge: 'आम तौर पर साथ नहीं ली जातीं',
    advice: 'अगली खुराक से पहले डॉक्टर से बात करें। डॉक्टर की लिखी दवा अपने-आप बंद न करें।',
  },
  use_with_doctor_guidance: {
    badge: 'सिर्फ़ डॉक्टर की सलाह से',
    advice: 'डॉक्टर या फ़ार्मासिस्ट से पूछें कि क्या दोनों दवाएँ साथ लेना तय है, और इन्हें सुरक्षित तरीके से कैसे लें।',
  },
} as const
