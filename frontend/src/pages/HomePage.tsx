import React from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  ChevronDown,
  ClipboardPlus,
  FileText,
  Info,
  Lock,
  Pill,
  Search,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import { type NavTab } from '../components/Header'
import { tr, useLang } from '../lib/lang'

interface HomePageProps {
  onNavigate: (tab: NavTab) => void
}

type Pair = [string, string]

interface NavCardItem {
  id: NavTab
  Icon: LucideIcon
  title: Pair
  description: Pair
}

const EXPLORE_CARDS: NavCardItem[] = [
  {
    id: 'intake',
    Icon: ClipboardPlus,
    title: ['Report a problem', 'परेशानी बताएँ'],
    description: [
      'Describe symptoms in English, Hindi, or Hinglish and check against SIDER & FDA data.',
      'अंग्रेज़ी, हिंदी या हिंग्लिश में लक्षण बताएँ और SIDER व FDA डेटा से जाँचें।',
    ],
  },
  {
    id: 'cabinet',
    Icon: Pill,
    title: ['My medicines', 'मेरी दवाइयाँ'],
    description: [
      'Private on-device family medicine lists, duplicate & risky-pair alerts, and saved past reports.',
      'डिवाइस पर सुरक्षित पारिवारिक दवा सूची, दोहरी दवा व जोखिम चेतावनी, और पिछली रिपोर्टें।',
    ],
  },
  {
    id: 'lookup',
    Icon: Search,
    title: ['Look up a medicine', 'दवा खोजें'],
    description: [
      'Search 249,000+ Indian brands to see active salts, side effects, and precautions.',
      '2,49,000+ भारतीय ब्रांड खोजकर सक्रिय सामग्री, साइड इफ़ेक्ट और सावधानियाँ देखें।',
    ],
  },
  {
    id: 'observatory',
    Icon: BarChart3,
    title: ['Safety trends', 'सुरक्षा रुझान'],
    description: [
      'Live anonymized pharmacovigilance signals, regional clusters, and weekly reporting trends.',
      'अनाम राष्ट्रीय सुरक्षा संकेत, क्षेत्रीय क्लस्टर और साप्ताहिक रिपोर्टिंग रुझान।',
    ],
  },
  {
    id: 'validation',
    Icon: ShieldCheck,
    title: ['How it works', 'यह कैसे काम करता है'],
    description: [
      'Deterministic clinical rules, data provenance, benchmark scores, and zero-PII audit.',
      'निश्चित क्लिनिकल नियम, डेटा स्रोत, बेंचमार्क परिणाम और ज़ीरो-PII ऑडिट।',
    ],
  },
]

const TERMS_ITEMS: { heading: Pair; body: Pair }[] = [
  {
    heading: ['Not medical advice or diagnosis:', 'चिकित्सीय सलाह या निदान नहीं:'],
    body: [
      'VigilRx is an informational and adverse-event reporting aid only; it does not diagnose conditions, prescribe treatment, or replace a qualified doctor or pharmacist.',
      'VigilRx केवल जानकारी देने और दवा से जुड़ी प्रतिकूल घटना (साइड इफ़ेक्ट) दर्ज करने का सहायक टूल है; यह किसी बीमारी का निदान नहीं करता, इलाज नहीं लिखता, और न ही किसी योग्य डॉक्टर या फ़ार्मासिस्ट का विकल्प है।',
    ],
  },
  {
    heading: ['Emergency & prescribed medicines:', 'इमरजेंसी और डॉक्टर की लिखी दवाएँ:'],
    body: [
      'Never stop or change a prescribed medicine without consulting your doctor. For urgent symptoms (difficulty breathing, lip/throat swelling, chest pain, fainting, severe bleeding), call 112 or go to the nearest emergency room immediately.',
      'अपने डॉक्टर से पूछे बिना कोई भी लिखी हुई दवा बंद न करें या न बदलें। गंभीर लक्षणों (साँस लेने में तकलीफ़, होंठ या गले में सूजन, सीने में दर्द, बेहोशी, या तेज़ रक्तस्राव) में तुरंत 112 पर कॉल करें या सबसे नज़दीकी इमरजेंसी अस्पताल जाएँ।',
    ],
  },
  {
    heading: ['Deterministic safety engine:', 'निश्चित (Deterministic) सुरक्षा इंजन:'],
    body: [
      'All drug matching, duplicate-ingredient alerts, interaction warnings, and triage rules are computed by deterministic code. Optional AI parsing (text, voice, or strip photo) only fills form suggestions that you must explicitly review and confirm.',
      'दवाओं का मिलान, एक जैसी सामग्री (डुप्लीकेट) की चेतावनी, दवाओं के परस्पर असर की चेतावनी और सलाह के नियम पूरी तरह निश्चित कोड द्वारा तय किए जाते हैं। वैकल्पिक AI सुविधा (टेक्स्ट, आवाज़ या पत्ती की फ़ोटो) केवल फ़ॉर्म में सुझाव भरती है, जिन्हें आपको स्वयं जाँचकर पक्का करना होता है।',
    ],
  },
  {
    heading: ['Reference limitations:', 'संदर्भ डेटा की सीमाएँ:'],
    body: [
      'Label and interaction checks draw from the Indian A–Z brand catalogue, SIDER 4.1, openFDA labels/FAERS, and a curated high-risk interaction list; absence of an alert does not guarantee safety.',
      'लेबल और इंटरैक्शन की जाँच भारतीय A–Z ब्रांड सूची, SIDER 4.1, openFDA लेबल/FAERS और एक चुनिंदा उच्च-जोखिम इंटरैक्शन सूची पर आधारित है; किसी चेतावनी का न दिखना पूरी सुरक्षा की गारंटी नहीं है।',
    ],
  },
]

const PRIVACY_ITEMS: { heading: Pair; body: Pair }[] = [
  {
    heading: [
      'Zero-PII & Data Minimization (DPDP Act 2023 aligned):',
      'ज़ीरो-PII और न्यूनतम डेटा संग्रह (DPDP अधिनियम 2023 के अनुरूप):',
    ],
    body: [
      'We never ask for or store your name, phone number, email, Aadhaar, exact date of birth, or street address on our servers.',
      'हम अपने सर्वर पर कभी भी आपका नाम, फ़ोन नंबर, ईमेल, आधार, जन्म की सही तारीख़ या घर का पता न तो माँगते हैं और न ही सहेजते हैं।',
    ],
  },
  {
    heading: ['On-device personal records:', 'आपके डिवाइस पर निजी रिकॉर्ड:'],
    body: [
      'Family profiles (My medicines) and saved receipts (Saved past reports) stay exclusively on your own device (localStorage / Android native storage) and can be permanently erased in one tap via Delete everything on this device.',
      'परिवार की दवा सूचियाँ (मेरी दवाइयाँ) और सहेजी गई रसीदें (सहेजी गई पिछली रिपोर्टें) केवल आपके अपने डिवाइस (localStorage / Android लोकल स्टोरेज) पर रहती हैं और "इस डिवाइस से सब कुछ हटाएँ" बटन से एक टैप में स्थायी रूप से मिटाई जा सकती हैं।',
    ],
  },
  {
    heading: ['De-identified safety reporting:', 'अनाम (De-identified) सुरक्षा रिपोर्टिंग:'],
    body: [
      'Submitted reports store only coarse ISO week (YYYY-Www), age band, state/district, resolved generic ingredients, and standard MedDRA symptom terms. Demographic cells with fewer than 5 reports (n < 5) are automatically suppressed.',
      'भेजी गई रिपोर्टों में केवल रिपोर्ट का हफ़्ता (ISO week YYYY-Www), उम्र का समूह, राज्य/ज़िला, पहचानी गई जेनेरिक सामग्री और मानक MedDRA लक्षण शब्द ही सहेजे जाते हैं। 5 से कम रिपोर्टों (n < 5) वाले समूह अपने-आप छिपा दिए जाते हैं।',
    ],
  },
  {
    heading: ['Transient AI processing:', 'अस्थायी AI प्रोसेसिंग:'],
    body: [
      'When you choose AI text/voice extraction or strip photo scanning, the input is sent transiently to Google Gemini to extract structured fields and is never saved to our database. Manual Pick from lists mode sends nothing to third-party AI.',
      'जब आप AI से टेक्स्ट/आवाज़ समझने या दवा की पत्ती स्कैन करने का विकल्प चुनते हैं, तो वह इनपुट केवल फ़ॉर्म के फ़ील्ड निकालने के लिए अस्थायी रूप से Google Gemini को भेजा जाता है और हमारे डेटाबेस में कभी सेव नहीं होता। मैनुअल "सूची से चुनें" मोड में किसी थर्ड-पार्टी AI को कुछ भी नहीं भेजा जाता।',
    ],
  },
]

const HACKATHON_ITEMS: { heading: Pair; body: Pair }[] = [
  {
    heading: ['Live backend & lookup engine:', 'लाइव बैकएंड और दवा खोज इंजन:'],
    body: [
      'Hosted on Render (udbhav-live-backend.onrender.com) running FastAPI with a read-only knowledge.db built at deploy time from the 253,973-row Indian medicines dataset and bundled SIDER 4.1 files.',
      'Render (udbhav-live-backend.onrender.com) पर FastAPI के साथ होस्ट किया गया है, जिसमें डिप्लॉय के समय 2,53,973 भारतीय दवाओं के डेटासेट और SIDER 4.1 फ़ाइलों से बना रीड-ओनली knowledge.db उपयोग होता है।',
    ],
  },
  {
    heading: ['Live database & practice data:', 'लाइव डेटाबेस और अभ्यास डेटा:'],
    body: [
      'Anonymized submissions are persisted in Neon Postgres with zero personal identifiers and zero raw text/audio/images. For judging and demonstration, Safety trends also includes a clearly labelled, toggleable 1,620-report synthetic practice cohort (Demo data switch) so signal detection can be demonstrated transparently without misrepresenting simulated data as real clinical harm.',
      'अनाम रिपोर्टें Neon Postgres में बिना किसी व्यक्तिगत पहचान और बिना किसी मूल टेक्स्ट, आवाज़ या फ़ोटो के सहेजी जाती हैं। मूल्यांकन और प्रदर्शन के लिए "सुरक्षा रुझान" में स्पष्ट रूप से लेबल किया गया, टॉगल करने योग्य 1,620 रिपोर्टों का सिंथेटिक अभ्यास डेटा ("अभ्यास डेटा" स्विच) भी शामिल है, ताकि सिग्नल पहचान को पारदर्शी ढंग से दिखाया जा सके और नकली डेटा को वास्तविक क्लिनिकल नुकसान के रूप में न दिखाया जाए।',
    ],
  },
  {
    heading: ['Web + Android & future roadmap:', 'वेब + Android ऐप और आगे की योजना:'],
    body: [
      'Delivered as both a responsive web app and a compiled Android app (.apk) with on-device family storage. For full post-hackathon production rollout, our roadmap adds user-controlled end-to-end encrypted prescription and report vaults, pharmacy strip QR scanning, and official PvPI / ABHA compliance workflows.',
      'यह रिस्पॉन्सिव वेब ऐप और ऑन-डिवाइस पारिवारिक स्टोरेज वाले कंपाइल्ड Android ऐप (.apk), दोनों रूपों में उपलब्ध है। हैकाथॉन के बाद पूर्ण प्रोडक्शन रोलआउट के लिए हमारी योजना में यूज़र-नियंत्रित एंड-टू-एंड एन्क्रिप्टेड पर्ची व रिपोर्ट वॉल्ट, फ़ार्मेसी पत्ती QR स्कैनिंग, और आधिकारिक PvPI / ABHA अनुपालन वर्कफ़्लो जोड़ना शामिल है।',
    ],
  },
]

export const HomePage: React.FC<HomePageProps> = ({ onNavigate }) => {
  useLang()

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
      {/* 1. Clean Hero Card */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-[#0B5E58]">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          {tr('Private · No account required', 'निजी · कोई अकाउंट नहीं चाहिए')}
        </span>

        <div className="space-y-2.5">
          <h1 className="text-2xl font-bold leading-tight text-slate-900 sm:text-4xl">
            {tr(
              'Check medicine side effects. Protect your family.',
              'दवा के साइड इफ़ेक्ट जाँचें। अपने परिवार को सुरक्षित रखें।'
            )}
          </h1>
          <p className="text-sm leading-relaxed text-slate-600 sm:text-lg">
            {tr(
              'Built for India’s 250,000+ medicine brands. Get clear guidance in English or Hindi, keep a private family medicine list, and help spot safety signals early.',
              'भारत के 2,50,000+ दवा ब्रांडों के लिए बनाया गया। अंग्रेज़ी या हिंदी में स्पष्ट सलाह पाएँ, परिवार की दवाओं की निजी सूची रखें, और सुरक्षा संकेतों को समय पर पकड़ने में मदद करें।'
            )}
          </p>
        </div>

        <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={() => onNavigate('intake')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#0B5E58] cursor-pointer sm:text-base"
          >
            <ClipboardPlus className="h-5 w-5" aria-hidden="true" />
            {tr('Report a problem', 'परेशानी बताएँ')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('cabinet')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 cursor-pointer sm:text-base"
          >
            <Pill className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
            {tr('My medicines', 'मेरी दवाइयाँ')}
          </button>
        </div>

        <div
          role="note"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 sm:text-sm"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
          <span>
            {tr(
              'Severe swelling, chest pain, or trouble breathing?',
              'गंभीर सूजन, सीने में दर्द या साँस लेने में तकलीफ़?'
            )}
          </span>
          <a href="tel:112" className="font-bold underline">
            {tr('Call 112 now', 'अभी 112 पर कॉल करें')}
          </a>
        </div>
      </section>

      {/* 2. Navigation Section */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
          {tr('Explore VigilRx', 'VigilRx में आगे बढ़ें')}
        </h2>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {EXPLORE_CARDS.map(({ id, Icon, title, description }) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              className="group flex flex-col items-start gap-2.5 rounded-2xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-teal-300 hover:bg-teal-50/30 cursor-pointer sm:p-5"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E]">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <ArrowRight
                  className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-[#0F766E]"
                  aria-hidden="true"
                />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900 sm:text-base">{tr(title[0], title[1])}</div>
                <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
                  {tr(description[0], description[1])}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 3. Legal, Privacy & Hackathon Disclosure Section */}
      <section className="space-y-3 border-t border-slate-200 pt-5 sm:pt-7">
        <h2 className="text-base font-semibold text-slate-900 sm:text-lg">
          {tr('Terms, privacy & transparency', 'शर्तें, गोपनीयता और पारदर्शिता')}
        </h2>

        <details className="group rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-slate-900 sm:text-base [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-2">
              <FileText className="h-4 w-4 shrink-0 text-[#0F766E]" aria-hidden="true" />
              {tr('Terms of Use', 'उपयोग की शर्तें')}
            </span>
            <ChevronDown
              className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ul className="mt-3.5 list-disc space-y-2.5 pl-5 text-xs leading-relaxed text-slate-700 sm:text-sm">
            {TERMS_ITEMS.map(({ heading, body }) => (
              <li key={heading[0]}>
                <strong className="font-semibold text-slate-900">{tr(heading[0], heading[1])}</strong>{' '}
                {tr(body[0], body[1])}
              </li>
            ))}
          </ul>
        </details>

        <details className="group rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-slate-900 sm:text-base [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[#0F766E]" aria-hidden="true" />
              {tr('Privacy Policy', 'गोपनीयता नीति')}
            </span>
            <ChevronDown
              className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <ul className="mt-3.5 list-disc space-y-2.5 pl-5 text-xs leading-relaxed text-slate-700 sm:text-sm">
            {PRIVACY_ITEMS.map(({ heading, body }) => (
              <li key={heading[0]}>
                <strong className="font-semibold text-slate-900">{tr(heading[0], heading[1])}</strong>{' '}
                {tr(body[0], body[1])}
              </li>
            ))}
          </ul>
        </details>

        <div className="space-y-2.5 rounded-2xl border border-teal-200 bg-teal-50/60 p-4 sm:p-6">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Info className="h-5 w-5 shrink-0 text-[#0F766E]" aria-hidden="true" />
            {tr('For the purpose of this hackathon', 'इस हैकाथॉन के उद्देश्य के लिए')}
          </h3>
          <ul className="list-disc space-y-2 pl-5 text-xs leading-relaxed text-slate-700 sm:text-sm">
            {HACKATHON_ITEMS.map(({ heading, body }) => (
              <li key={heading[0]}>
                <strong className="font-semibold text-slate-900">{tr(heading[0], heading[1])}</strong>{' '}
                {tr(body[0], body[1])}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  )
}
