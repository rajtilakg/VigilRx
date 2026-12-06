// Plain words for safety-trend signals, in the chosen language. Statistical terms stay in the expert sections.
import type { SignalRecord } from './api'
import { getLang, tr } from './lang'

type Words = { label: string; cls: string; sentence: string }

// Getters: the words are picked in the chosen language each time they are read.
export const PRIORITY_TEXT: Record<SignalRecord['triage_priority'], Words> = {
  get high() {
    return {
      label: tr('Look into first', 'पहले जाँचें'),
      cls: 'bg-red-100 text-red-900',
      sentence: tr('Experts should look at this first.', 'विशेषज्ञों को इसे सबसे पहले देखना चाहिए।'),
    }
  },
  get medium() {
    return {
      label: tr('Look into', 'जाँचें'),
      cls: 'bg-amber-100 text-amber-950',
      sentence: tr('Experts should look at this.', 'विशेषज्ञों को इसे देखना चाहिए।'),
    }
  },
  get low() {
    return {
      label: tr('Keep watching', 'नज़र रखें'),
      cls: 'bg-slate-100 text-slate-800',
      sentence: tr('Nothing to act on yet; we keep watching it.', 'अभी कुछ करने की ज़रूरत नहीं; हम इस पर नज़र रख रहे हैं।'),
    }
  },
}

/** "Listed in SIDER 4.1: common (…)" and similar -> what it means for the reader. */
export function labelStatus(status: string): Words {
  const s = status.toLowerCase()
  if (s.startsWith('listed')) {
    return {
      label: tr('Known side effect', 'जाना-पहचाना साइड इफ़ेक्ट'),
      cls: 'bg-emerald-50 text-emerald-900',
      sentence: tr(
        'It is already listed as a side effect of this medicine.',
        'यह इस दवा के साइड इफ़ेक्ट में पहले से दर्ज है।'
      ),
    }
  }
  if (s.startsWith('not found') || s.startsWith('not listed') || s.includes('not on openfda label')) {
    return {
      label: tr('Not on the label', 'लेबल पर नहीं'),
      cls: 'bg-orange-50 text-orange-900',
      sentence: tr(
        'It is not listed as a side effect of this medicine in the labels we checked, so it may be new.',
        'हमने जिन लेबलों को देखा, उनमें यह इस दवा का साइड इफ़ेक्ट नहीं लिखा है, इसलिए यह नया हो सकता है।'
      ),
    }
  }
  return {
    label: tr('Label not checked', 'लेबल जाँचा नहीं जा सका'),
    cls: 'bg-slate-100 text-slate-800',
    sentence: tr(
      'We could not check whether the medicine’s label lists it.',
      'हम नहीं जाँच सके कि दवा के लेबल पर यह लिखा है या नहीं।'
    ),
  }
}

/** "about 3 times as often as" / "लगभग 3 गुना ज़्यादा": exact ratios stay in the expert view. */
export function howMuchMoreOften(prr: number): string {
  if (getLang() === 'hi') {
    if (prr >= 10) return '10 गुना से भी ज़्यादा'
    if (prr >= 1.95) return `लगभग ${Math.round(prr)} गुना ज़्यादा`
    return 'थोड़ा ज़्यादा'
  }
  if (prr >= 10) return 'more than 10 times as often as'
  if (prr >= 1.95) return `about ${Math.round(prr)} times as often as`
  return 'a little more often than'
}

/** "3 times as often as other medicines" / "दूसरी दवाओं के मुकाबले लगभग 3 गुना ज़्यादा": the whole comparison. */
export function comparedWithOthers(prr: number): string {
  return getLang() === 'hi'
    ? `दूसरी दवाओं के मुकाबले ${howMuchMoreOften(prr)}`
    : `${howMuchMoreOften(prr)} with other medicines`
}

/** Medicine name for use mid-sentence: lowercase the words, but keep codes such as "Lot #SIM-26G" as written. */
export function inlineSalt(name: string): string {
  if (getLang() === 'hi') return name
  return name
    .split(/(\s+)/)
    .map((w) => (/[\d#]/.test(w) ? w : w.toLowerCase()))
    .join('')
}

/** A medicine name for a list or menu: "Paracetamol". */
export function saltTitle(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** The rule that set the priority. English comes from the server; Hindi is rebuilt from the same numbers. */
export function priorityRuleText(s: SignalRecord): string {
  if (getLang() !== 'hi') return s.priority_rule_reason
  if (s.triage_priority === 'high') {
    const drivers: string[] = []
    if (labelStatus(s.expectedness_status).label === 'लेबल पर नहीं') drivers.push('जाँचे गए स्रोतों में दर्ज नहीं')
    if (s.seriousness_share_pct != null && /serious/.test(s.priority_rule_reason))
      drivers.push(`${s.seriousness_share_pct}% गंभीर (ज्ञात n=${s.serious_known_count})`)
    if (s.poisson_fdr_p != null && s.poisson_fdr_p < 0.001) drivers.push(`भौगोलिक FDR p=${s.poisson_fdr_p.toExponential(1)}`)
    return `IC_025≈${s.ic_025} (>0), PRR=${s.prr} (>=2), ${drivers.join(', ')}`
  }
  if (s.triage_priority === 'medium')
    return `${strengthText(s.statistical_strength)} disproportionality (PRR=${s.prr}, IC_025≈${s.ic_025}); पैटर्न पर नज़र रखें।`
  return 'जाना-पहचाना रिएक्शन, स्रोत उपलब्ध नहीं, या disproportionality की सीमा से नीचे।'
}

export function strengthText(v: string): string {
  const hi: Record<string, string> = { strong: 'मज़बूत', moderate: 'मध्यम', weak: 'कमज़ोर' }
  const en: Record<string, string> = { strong: 'Strong', moderate: 'Moderate', weak: 'Weak' }
  return (getLang() === 'hi' ? hi[v] : en[v]) ?? v
}

export function completenessText(v: string): string {
  const hi: Record<string, string> = { high: 'ज़्यादा', moderate: 'मध्यम', limited: 'सीमित' }
  return getLang() === 'hi' ? hi[v] ?? v : v
}

export const STABILITY_TEXT: Record<'stable' | 'moderate' | 'limited', { label: string; cls: string; hint: string }> = {
  get stable() {
    return {
      label: tr('Steady evidence', 'स्थिर डेटा'),
      cls: 'bg-teal-50 text-teal-900 border border-teal-200',
      hint: tr(
        'Enough reports with a narrow confidence range.',
        'पर्याप्त रिपोर्टें और सँकरा confidence दायरा।'
      ),
    }
  },
  get moderate() {
    return {
      label: tr('Moderate evidence', 'मध्यम डेटा'),
      cls: 'bg-slate-100 text-slate-800 border border-slate-200',
      hint: tr(
        'Useful early pattern, though more reports will narrow the range.',
        'उपयोगी शुरुआती पैटर्न, हालांकि और रिपोर्टों से दायरा और साफ़ होगा।'
      ),
    }
  },
  get limited() {
    return {
      label: tr('Limited early evidence', 'सीमित शुरुआती डेटा'),
      cls: 'bg-amber-50 text-amber-950 border border-amber-200',
      hint: tr(
        'Small report count or wide confidence range; treat as an early clue.',
        'कम रिपोर्टें या चौड़ा confidence दायरा; इसे शुरुआती संकेत की तरह देखें।'
      ),
    }
  },
}

export function formatPOrQ(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return '—'
  if (v < 0.0001) return '<0.0001'
  if (v < 0.001) return v.toExponential(1)
  if (v < 0.01) return v.toFixed(4)
  return v.toFixed(3)
}

export function cohortLabelText(v: string): string {
  if (getLang() !== 'hi') return v
  if (/simulated demo/i.test(v)) return 'अभ्यास (नकली) डेटा'
  if (/live user/i.test(v)) return 'असली रिपोर्टें'
  if (/mixed/i.test(v)) return 'मिला-जुला (अभ्यास + असली)'
  return v
}
