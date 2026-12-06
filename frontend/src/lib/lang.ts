// The app language (EN | हिंदी). One switch in the header; the choice is kept on this device only.
// App subscribes with useLang(), so a change re-renders every screen, and tr() picks the text.
import { useSyncExternalStore } from 'react'

export type Lang = 'en' | 'hi'

const LANG_KEY = 'vigilrx.lang'
const listeners = new Set<() => void>()

function readLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'hi' ? 'hi' : 'en'
  } catch {
    return 'en'
  }
}

let current: Lang = readLang()
if (typeof document !== 'undefined') document.documentElement.lang = current

export function getLang(): Lang {
  return current
}

export function setLang(lang: Lang) {
  if (lang === current) return
  current = lang
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {
    // Private mode: the choice just isn't remembered.
  }
  document.documentElement.lang = lang
  listeners.forEach((l) => l())
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => current,
    () => 'en'
  )
}

/** The text in the chosen language: tr('Close', 'बंद करें'). */
export function tr(en: string, hi: string): string {
  return current === 'hi' ? hi : en
}

/** Numbers stay in international digits in both languages (as on medicine packs and lab reports). */
export function num(n: number): string {
  return n.toLocaleString('en-IN')
}

// Messages the server can send, in Hindi. Anything else falls back to a plain Hindi message by type.
const SERVER_ERRORS_HI: [RegExp, string][] = [
  [/rate limit|too many tries/i, 'थोड़े समय में बहुत ज़्यादा कोशिशें हो गईं। एक मिनट रुककर फिर कोशिश करें।'],
  [/photo is too large/i, 'फ़ोटो बहुत बड़ी है। नई फ़ोटो लें या छोटी फ़ोटो चुनें।'],
  [/choose a photo/i, 'दवा की पत्ती या डिब्बे की फ़ोटो (JPG, PNG, WEBP या HEIC) चुनें।'],
  [/choose your state/i, 'सूची से अपना राज्य चुनें।'],
  [/town or district/i, 'सूची से अपना शहर या ज़िला चुनें, या "अन्य" चुनें।'],
  [/requires explicit user confirmation/i, 'एक दवा का मिलान पक्का नहीं है। भेजने से पहले उसे पक्का करें।'],
  [/could not be resolved/i, 'एक दवा पहचानी नहीं जा सकी। सूची से सही ब्रांड चुनें या उसका जेनेरिक नाम लिखें।'],
  [/could not recognise the symptom/i, 'एक लक्षण पहचाना नहीं जा सका। उसे सूची से चुनें।'],
  [/audio upload exceeds/i, 'रिकॉर्डिंग बहुत लंबी है। छोटी रिकॉर्डिंग करें या लिखकर बताएँ।'],
  [/disabled in this environment/i, 'इस सर्वर पर अभ्यास डेटा बदलना बंद है।'],
  [/answers are missing/i, 'कुछ जवाब छूट गए हैं या सही नहीं हैं। फ़ॉर्म जाँचें।'],
  [/server had a problem/i, 'हमारे सर्वर में दिक़्क़त आई। थोड़ी देर में फिर कोशिश करें।'],
  [/reach the server/i, 'सर्वर से जुड़ नहीं पाए। इंटरनेट जाँचें और फिर कोशिश करें।'],
]

/** A plain message for an error, in the chosen language. `fallbackEn/Hi` describe what failed. */
export function errorText(err: unknown, fallbackEn: string, fallbackHi: string): string {
  const msg = err instanceof Error ? err.message : ''
  if (current === 'hi') {
    for (const [re, hi] of SERVER_ERRORS_HI) if (re.test(msg)) return hi
    return fallbackHi
  }
  return msg || fallbackEn
}
