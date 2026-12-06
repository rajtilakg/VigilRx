import React, { useEffect, useMemo, useState } from 'react'
import { Check, Download, Play, X } from 'lucide-react'
import { api } from '../lib/api'
import { downloadCsv, downloadJson } from '../lib/caseExport'
import { getLang, num, tr } from '../lib/lang'

const card = 'rounded-2xl border border-slate-200 bg-white p-4 sm:p-8'

// [English, Hindi] pairs, picked with tr() when the page renders.
type Pair = [string, string]

const STEPS: { title: Pair; text: Pair }[] = [
  {
    title: ['You tell us what happened', 'आप बताते हैं कि क्या हुआ'],
    text: [
      'Type or speak in English or Hindi, or pick from lists. Add the medicines you took and what you are feeling.',
      'हिंदी या अंग्रेज़ी में लिखें या बोलें, या सूची से चुनें। ली गई दवाएँ और आप क्या महसूस कर रहे हैं, जोड़ें।',
    ],
  },
  {
    title: ['We check it against what is known', 'हम इसे जानी-पहचानी जानकारी से मिलाते हैं'],
    text: [
      'We find what is inside each medicine and check your symptoms against its known side effects. We also check your past illnesses and whether two medicines contain the same thing.',
      'हम पता करते हैं कि हर दवा में क्या है और आपके लक्षणों को उसके जाने-पहचाने साइड इफ़ेक्ट से मिलाते हैं। हम आपकी पुरानी बीमारियाँ भी देखते हैं, और यह भी कि कहीं दो दवाओं में एक ही चीज़ तो नहीं।',
    ],
  },
  {
    title: ['You get a clear answer', 'आपको साफ़ जवाब मिलता है'],
    text: [
      'We tell you whether it is a known side effect and whether to see a doctor, and how soon. You also get a short report to show your doctor.',
      'हम बताते हैं कि यह जाना-पहचाना साइड इफ़ेक्ट है या नहीं, और डॉक्टर को दिखाना है या नहीं, और कितनी जल्दी। डॉक्टर को दिखाने के लिए एक छोटी रिपोर्ट भी मिलती है।',
    ],
  },
]

const SOURCES: { name: Pair; what: Pair }[] = [
  {
    name: ['List of medicines sold in India', 'भारत में बिकने वाली दवाओं की सूची'],
    what: ['Brand names and what is inside them.', 'ब्रांड के नाम और उनके अंदर क्या है।'],
  },
  {
    name: ['SIDER 4.1', 'SIDER 4.1'],
    what: [
      'Known side effects from medicine labels, and how often they happen.',
      'दवा के लेबलों से जाने-पहचाने साइड इफ़ेक्ट, और वे कितनी बार होते हैं।',
    ],
  },
  {
    name: ['US medicine labels (openFDA)', 'US के दवा लेबल (openFDA)'],
    what: ['The official side-effect lists on US labels.', 'US लेबलों पर साइड इफ़ेक्ट की आधिकारिक सूचियाँ।'],
  },
  {
    name: ['US side-effect reports (FAERS)', 'US की साइड इफ़ेक्ट रिपोर्टें (FAERS)'],
    what: ['How many times people in the US reported a problem.', 'US में लोगों ने कितनी बार कोई परेशानी बताई।'],
  },
  {
    name: ['Rules written for VigilRx', 'VigilRx के लिए लिखे गए नियम'],
    what: [
      'Emergency warning signs, and medicines that need extra care with some illnesses. These rules decide the advice.',
      'इमरजेंसी के चेतावनी संकेत, और वे दवाएँ जिनमें कुछ बीमारियों के साथ ख़ास सावधानी चाहिए। सलाह यही नियम तय करते हैं।',
    ],
  },
]

const KEEP: Pair[] = [
  ['The medicines and standard symptom terms', 'दवाएँ और लक्षणों के मानक शब्द'],
  ['Your answers to the questions, like when it started and how bad it was', 'सवालों के आपके जवाब, जैसे कब शुरू हुआ और कितना गंभीर था'],
  ['Age group and optional sex (not your exact age)', 'उम्र का समूह और वैकल्पिक लिंग (सही उम्र नहीं)'],
  ['Town and state', 'शहर और राज्य'],
  ['The week of the report (not the exact date)', 'रिपोर्ट का हफ़्ता (सही तारीख़ नहीं)'],
]
const NEVER_KEEP: Pair[] = [
  ['Your name or phone number', 'आपका नाम या फ़ोन नंबर'],
  ['What you typed or said', 'आपने जो लिखा या बोला'],
  ['Voice recordings', 'आवाज़ की रिकॉर्डिंग'],
  ['Your past illnesses', 'आपकी पुरानी बीमारियाँ'],
]

// Hindi for the fixed server texts on this page (same order as the server list).
const SAFEGUARDS_HI = [
  'कम से कम डेटा: मरीज़ की लिखी बात और आवाज़ सिर्फ़ मेमोरी में थोड़ी देर के लिए प्रोसेस होती है और vigilrx.db या knowledge.db में कभी सेव नहीं होती।',
  'डेटाबेस में मरीज़ का नाम, फ़ोन, ईमेल, धर्म, आधार, जन्म की सही तारीख़ या गली का पता रखने की कोई जगह ही नहीं है।',
  'सही तारीख़ या समय की जगह सिर्फ़ रिपोर्ट का हफ़्ता (ISO week YYYY-Www) रखा जाता है।',
  'सुरक्षा रुझान में 5 से कम रिपोर्टों वाले समूह (n < 5) अपने-आप छिपा दिए जाते हैं।',
]
const SYMPTOM_NOTE_HI =
  'दो अलग जाँचें, जिनमें जवाब पहले से लीक नहीं होते: Track A में बिना AI वाला मिलान उन अंग्रेज़ी वाक्यांशों पर जाँचा गया जो शब्द-सूची में नहीं हैं; Track B में हिंग्लिश वाक्यांशों से MedDRA तक का अनुवाद जाँचा गया (सही जवाबों की समीक्षा MBBS सलाहकार करेंगे)।'
const SIGNAL_NOTE_HI = 'नकली डेटा पर तरीके की एक सीधी जाँच (असली दुनिया में क्लिनिकल सत्यापन नहीं)।'
const COUNTING_HI =
  'गिनती: हर रिपोर्ट उसकी हर दवा-सामग्री के लिए एक बार और हर रिएक्शन के लिए एक बार गिनी जाती है। 2×2 तालिकाएँ दवा के फ़िल्टर से पहले, चुने गए पूरे डेटा को कुल (N) मानती हैं। IC/IC₀₂₅ के लिए Norén Bayesian shrinkage का अनुमान लिया गया है। जगहों के समूह के लिए Benjamini–Hochberg FDR सुधार। 5 से कम रिपोर्टों वाले समूह छिपाए जाते हैं।'

const Pct: React.FC<{ label: string; value?: number; strong?: boolean }> = ({ label, value, strong }) => (
  <div className={`rounded-xl border p-3 sm:p-4 ${strong ? 'border-teal-300 bg-teal-50' : 'border-slate-200'}`}>
    <div className="text-xs text-slate-700 sm:text-sm">{label}</div>
    <div className={`mt-1 text-xl font-bold tabular-nums sm:text-2xl ${strong ? 'text-[#0B5E58]' : 'text-slate-900'}`}>
      {value ?? '—'}%
    </div>
  </div>
)

const EVAL_CATEGORY_LABELS: Record<string, Pair> = {
  all: ['All 50', 'सभी 50'],
  indian_brands_expected: ['Indian brands', 'भारतीय ब्रांड'],
  otc_and_spellings: ['OTC & spellings', 'OTC और स्पेलिंग'],
  hinglish_multilingual: ['Hinglish', 'हिंग्लिश'],
  devanagari_hindi: ['Hindi (देवनागरी)', 'हिंदी (देवनागरी)'],
  emergency_red_flags: ['Red flags', 'इमरजेंसी संकेत'],
  unexpected_unlisted: ['Unexpected', 'अप्रत्याशित'],
  interactions_and_duplicates: ['Interactions', 'दवा टकराव'],
  condition_risks: ['Past illness', 'पुरानी बीमारी'],
  robustness_negation_typo_guard: ['Negation & guards', 'नकार व सुरक्षा'],
}

export const ValidationPage: React.FC<{ onTryScenario?: (description: string, id: string) => void }> = ({
  onTryScenario,
}) => {
  const [data, setData] = useState<any>(null)
  const [failed, setFailed] = useState(false)
  const [evalMode, setEvalMode] = useState<'live' | 'offline'>('live')
  const [evalCat, setEvalCat] = useState<string>('all')
  const [showAllScenarios, setShowAllScenarios] = useState(false)

  useEffect(() => {
    api
      .getValidationOverview()
      .then(setData)
      .catch(() => setFailed(true))
  }, [])

  const csv = data?.csv_audit || {}
  const priv = data?.privacy_audit || {}
  const bm = data?.benchmarks
  const eval50 = data?.eval_50
  const activeRun = eval50 ? (evalMode === 'live' && eval50.live ? eval50.live : eval50.offline ?? eval50.live) : null
  const evalRows: any[] = useMemo(() => {
    const rows: any[] = activeRun?.results ?? []
    return evalCat === 'all' ? rows : rows.filter((r) => r.category === evalCat)
  }, [activeRun, evalCat])
  const visibleEvalRows = showAllScenarios ? evalRows : evalRows.slice(0, 8)

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3.5 py-4 sm:space-y-8 sm:px-6 sm:py-10">
      <div className="space-y-3">
        <h1 className="text-xl font-bold text-slate-900 sm:text-3xl">{tr('How it works', 'यह कैसे काम करता है')}</h1>
        <p className="text-sm text-slate-700 sm:text-lg">
          {tr(
            'VigilRx helps you check whether a problem after taking a medicine is a known side effect, and whether you should see a doctor.',
            'VigilRx से आप जाँच सकते हैं कि दवा लेने के बाद हुई परेशानी जाना-पहचाना साइड इफ़ेक्ट है या नहीं, और क्या आपको डॉक्टर को दिखाना चाहिए।'
          )}
        </p>
      </div>

      <section className={`${card} space-y-5`}>
        <h2 className="text-xl font-semibold text-slate-900">{tr('Three steps', 'तीन कदम')}</h2>
        <ol className="space-y-5">
          {STEPS.map((s, i) => (
            <li key={s.title[0]} className="flex gap-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F766E] text-lg font-bold text-white">
                {i + 1}
              </span>
              <div>
                <div className="text-lg font-semibold text-slate-900">{tr(...s.title)}</div>
                <p className="mt-0.5 text-slate-700">{tr(...s.text)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="space-y-3 rounded-2xl border-2 border-red-300 bg-red-50 p-4 sm:p-8">
        <h2 className="text-xl font-semibold text-red-950">{tr('What VigilRx is not', 'VigilRx क्या नहीं है')}</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-red-950">
          <li>{tr('It is not a doctor and does not diagnose illness.', 'यह डॉक्टर नहीं है और बीमारी का निदान नहीं करता।')}</li>
          <li>
            {tr(
              'In an emergency, such as trouble breathing, swelling of the face or throat, or fainting, call',
              'इमरजेंसी में, जैसे साँस लेने में तकलीफ़, चेहरे या गले में सूजन, या बेहोशी हो, तो'
            )}{' '}
            <a href="tel:112" className="font-semibold underline">
              112
            </a>{' '}
            {tr('or go to the nearest hospital.', 'पर कॉल करें या सबसे पास के अस्पताल जाएँ।')}
          </li>
          <li>
            {tr(
              'Do not stop a medicine your doctor prescribed without asking them first.',
              'डॉक्टर की लिखी दवा उनसे पूछे बिना बंद न करें।'
            )}
          </li>
        </ul>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="text-xl font-semibold text-slate-900">{tr('Where the answers come from', 'जवाब कहाँ से आते हैं')}</h2>
        <ul className="divide-y divide-slate-200 border-y border-slate-200">
          {SOURCES.map((s) => (
            <li key={s.name[0]} className="py-3">
              <div className="font-semibold text-slate-900">{tr(...s.name)}</div>
              <div className="text-slate-700">{tr(...s.what)}</div>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-xl font-semibold text-slate-900">{tr('Where AI is used', 'AI कहाँ इस्तेमाल होता है')}</h2>
        <p className="text-slate-700">
          {tr(
            'When you type or speak, Google’s Gemini service reads it and fills in the form for you. That is all it does. You can check and change everything it filled in.',
            'जब आप लिखते या बोलते हैं, तो Google की Gemini सेवा उसे पढ़कर आपके लिए फ़ॉर्म भर देती है। बस इतना ही करती है। उसने जो भी भरा, आप सब जाँच और बदल सकते हैं।'
          )}
        </p>
        <p className="text-slate-700">
          {tr(
            'The advice itself, such as whether to see a doctor, comes from fixed rules and the sources above, never from the AI. If you choose “Pick from lists”, nothing is sent to Gemini.',
            'सलाह, जैसे डॉक्टर को दिखाना है या नहीं, तय नियमों और ऊपर के स्रोतों से आती है, AI से कभी नहीं। अगर आप “सूची से चुनें” चुनते हैं, तो Gemini को कुछ नहीं भेजा जाता।'
          )}
        </p>
      </section>

      <section className={`${card} space-y-5`}>
        <h2 className="text-xl font-semibold text-slate-900">{tr('Your privacy', 'आपकी निजता')}</h2>
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900">{tr('What we keep', 'हम क्या रखते हैं')}</h3>
            <ul className="space-y-2">
              {KEEP.map((k) => (
                <li key={k[0]} className="flex gap-2 text-slate-800">
                  <Check className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" />
                  {tr(...k)}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900">{tr('What we never keep', 'हम क्या कभी नहीं रखते')}</h3>
            <ul className="space-y-2">
              {NEVER_KEEP.map((k) => (
                <li key={k[0]} className="flex gap-2 text-slate-800">
                  <X className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
                  {tr(...k)}
                </li>
              ))}
            </ul>
          </div>
        </div>
        {data && !priv.audit_incomplete && (
          <p className={priv.zero_raw_text_verified ? 'text-[#0B5E58]' : 'text-red-800'}>
            {priv.zero_raw_text_verified
              ? tr(
                  'Checked just now: our databases hold no typed text or voice.',
                  'अभी-अभी जाँचा गया: हमारे डेटाबेस में कोई लिखा हुआ टेक्स्ट या आवाज़ नहीं है।'
                )
              : tr(
                  'Our automatic check found a problem with stored data. Please tell the team.',
                  'हमारी अपने-आप होने वाली जाँच में सेव डेटा में दिक़्क़त मिली। कृपया टीम को बताएँ।'
                )}
          </p>
        )}
      </section>

      <details className={card}>
        <summary className="flex min-h-11 cursor-pointer items-center text-lg font-semibold text-slate-900">
          {tr('How well it works (test results)', 'यह कितना अच्छा काम करता है (जाँच के नतीजे)')}
        </summary>
        {failed && (
          <p className="mt-3 text-slate-700">{tr('The test results could not be loaded.', 'जाँच के नतीजे लोड नहीं हो सके।')}</p>
        )}
        {!data && !failed && <p className="mt-3 text-slate-700">{tr('Loading…', 'लोड हो रहा है…')}</p>}
        {data && (
          <div className="mt-5 space-y-8">
            {activeRun && (
              <div className="space-y-4 rounded-2xl border border-teal-200 bg-teal-50/40 p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 sm:text-lg">
                      {tr(
                        `End-to-end patient test suite (${activeRun.total_scenarios} reproducible scenarios)`,
                        `एंड-टू-एंड मरीज़ जाँच (${activeRun.total_scenarios} दोहराई जा सकने वाली स्थितियाँ)`
                      )}
                    </h3>
                    <p className="mt-0.5 text-sm text-slate-700">
                      {tr(
                        'Every scenario runs through the real extraction, medicine resolver, symptom matcher, and clinical report evaluation pipeline on an isolated database.',
                        'हर स्थिति को असली एक्सट्रैक्शन, दवा पहचान, लक्षण मिलान और क्लिनिकल जाँच पाइपलाइन से चलाया गया है।'
                      )}
                    </p>
                  </div>
                  {eval50?.live && eval50?.offline && (
                    <div className="flex shrink-0 gap-1.5" role="tablist" aria-label={tr('Test mode', 'जाँच का तरीका')}>
                      {(
                        [
                          { id: 'live', en: 'Live AI + rules', hi: 'लाइव AI + नियम' },
                          { id: 'offline', en: 'Offline (no AI)', hi: 'ऑफ़लाइन (बिना AI)' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="tab"
                          aria-selected={evalMode === m.id}
                          onClick={() => setEvalMode(m.id)}
                          className={`min-h-9 rounded-full border px-3 text-xs font-medium cursor-pointer sm:text-sm ${
                            evalMode === m.id
                              ? 'border-[#0F766E] bg-[#0F766E] text-white'
                              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          {tr(m.en, m.hi)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <Pct label={tr('Medicines resolved', 'दवाएँ सही पहचानीं')} value={activeRun.summary?.medicine_resolution_pct} />
                  <Pct label={tr('Symptoms matched', 'लक्षण सही मिलाए')} value={activeRun.summary?.symptom_normalization_pct} />
                  <Pct label={tr('Triage & alerts', 'सलाह व चेतावनियाँ')} value={activeRun.summary?.report_evaluation_pct} />
                  <Pct label={tr('Full end-to-end', 'पूरी जाँच पास')} value={activeRun.summary?.end_to_end_pct} strong />
                </div>

                {/* Download controls */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadJson(
                        'vigilrx_eval_50_scenarios.json',
                        (activeRun.results ?? []).map((r: any) => ({
                          id: r.id,
                          category: r.category,
                          language: r.language,
                          description: r.description,
                          expected_salts: r.expected_salts,
                          expected_symptoms: r.expected_symptoms,
                        }))
                      )
                    }
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer sm:text-sm"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {tr('Download 50 test inputs (JSON)', '50 टेस्ट विवरण डाउनलोड (JSON)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadJson('vigilrx_eval_50_results.json', eval50)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer sm:text-sm"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {tr('Download full outcomes (JSON)', 'पूरे नतीजे डाउनलोड (JSON)')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        `vigilrx_eval_50_${activeRun.mode}.csv`,
                        [
                          'ID',
                          'Category',
                          'Language',
                          'Input_Description',
                          'Expected_Salts',
                          'Actual_Salts',
                          'Expected_Symptoms',
                          'Actual_Symptoms',
                          'Triage_Advice',
                          'Result',
                        ],
                        (activeRun.results ?? []).map((r: any) => [
                          r.id,
                          r.category,
                          r.language,
                          r.description,
                          (r.expected_salts ?? []).join('; '),
                          (r.actual_salts ?? []).join('; '),
                          (r.expected_symptoms ?? []).join('; '),
                          (r.actual_symptoms ?? []).join('; '),
                          r.receipt?.overall_advice ?? '',
                          r.checks?.overall_pass ? 'PASS' : 'FAIL',
                        ])
                      )
                    }
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer sm:text-sm"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {tr('Download CSV', 'CSV डाउनलोड')}
                  </button>
                </div>

                {/* Category filter pills */}
                <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {Object.entries(EVAL_CATEGORY_LABELS).map(([catKey, pair]) => (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => {
                        setEvalCat(catKey)
                        setShowAllScenarios(catKey !== 'all')
                      }}
                      className={`shrink-0 min-h-8 rounded-full border px-3 text-xs font-medium cursor-pointer ${
                        evalCat === catKey
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {tr(...pair)}
                    </button>
                  ))}
                </div>

                {/* Interactive scenario list with 1-click Try this */}
                <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                  {visibleEvalRows.map((r: any) => {
                    const pass = Boolean(r.checks?.overall_pass)
                    return (
                      <li key={r.id} className="space-y-1.5 p-3 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="mr-2 font-mono text-xs font-semibold text-slate-500">{r.id}</span>
                            <span className="font-medium text-slate-900">“{r.description}”</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                pass ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-100 text-amber-950'
                              }`}
                            >
                              {pass ? tr('PASS', 'पास') : tr('PARTIAL', 'आंशिक')}
                            </span>
                            {onTryScenario && (
                              <button
                                type="button"
                                onClick={() => onTryScenario(r.description, r.id)}
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#0F766E] bg-teal-50 px-2.5 text-xs font-semibold text-[#0B5E58] hover:bg-teal-100 cursor-pointer"
                              >
                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                {tr('Try this', 'आज़माएँ')}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span>
                            <b>{tr('Salts:', 'सामग्री:')}</b> {(r.actual_salts ?? []).join(', ') || tr('none (guard)', 'कोई नहीं')}
                          </span>
                          <span>
                            <b>{tr('Symptoms:', 'लक्षण:')}</b> {(r.actual_symptoms ?? []).join(', ') || '—'}
                          </span>
                          <span>
                            <b>{tr('Outcome:', 'नतीजा:')}</b>{' '}
                            <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">
                              {r.receipt?.overall_advice ?? 'n/a'}
                            </code>
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>

                {evalRows.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllScenarios((v) => !v)}
                    className="min-h-10 text-sm font-medium text-[#0F766E] underline cursor-pointer"
                  >
                    {showAllScenarios
                      ? tr('Show fewer scenarios', 'कम स्थितियाँ दिखाएँ')
                      : tr(`Show all ${evalRows.length} scenarios`, `सभी ${evalRows.length} स्थितियाँ दिखाएँ`)}
                  </button>
                )}
                <p className="text-xs text-slate-600">
                  {tr(
                    `Recorded ${activeRun.generated_at_utc}. Reproduce locally with: python scripts/run_eval_50.py --mode offline`,
                    `${activeRun.generated_at_utc} को दर्ज। खुद चलाने के लिए: python scripts/run_eval_50.py --mode offline`
                  )}
                </p>
              </div>
            )}

            {bm && (
              <>
                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">
                    {tr(
                      `Finding what is inside a medicine from its brand name (${bm.brand_resolution.total_queries} test names)`,
                      `ब्रांड नाम से पता करना कि दवा में क्या है (${bm.brand_resolution.total_queries} जाँच वाले नाम)`
                    )}
                  </h3>
                  <p className="text-slate-700">
                    {tr(
                      'Includes misspellings, combination medicines, old brands and US brands.',
                      'इनमें गलत स्पेलिंग, मिली-जुली दवाएँ, पुराने ब्रांड और US के ब्रांड शामिल हैं।'
                    )}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <Pct label={tr('Exact name match only', 'सिर्फ़ हूबहू नाम मिलान')} value={bm.brand_resolution.exact_baseline_pct} />
                    <Pct label={tr('US RxNorm service only', 'सिर्फ़ US की RxNorm सेवा')} value={bm.brand_resolution.rxnorm_only_pct} />
                    <Pct label="VigilRx" value={bm.brand_resolution.vigilrx_resolver_pct} strong />
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">
                    {tr('Matching everyday words to medical terms', 'रोज़ के शब्दों को डॉक्टरी शब्दों से मिलाना')}
                  </h3>
                  <p className="text-slate-700">{getLang() === 'hi' ? SYMPTOM_NOTE_HI : bm.symptom_normalization.note}</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Pct
                      label={tr(
                        `Without AI: right on the first try (${bm.symptom_normalization.track_a_deterministic.total} phrases)`,
                        `बिना AI: पहली बार में सही (${bm.symptom_normalization.track_a_deterministic.total} वाक्यांश)`
                      )}
                      value={bm.symptom_normalization.track_a_deterministic.recall_at_1_pct}
                    />
                    <Pct
                      label={tr(
                        `With AI, Hinglish: right on the first try (${bm.symptom_normalization.track_b_gemini_pipeline.total} phrases)`,
                        `AI के साथ, हिंग्लिश: पहली बार में सही (${bm.symptom_normalization.track_b_gemini_pipeline.total} वाक्यांश)`
                      )}
                      value={bm.symptom_normalization.track_b_gemini_pipeline.recall_at_1_pct}
                      strong
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">
                    {tr(
                      `Spotting a real pattern without false alarms (${bm.signal_detection.total_scenarios} made-up scenarios)`,
                      `बिना झूठी चेतावनी के असली पैटर्न पहचानना (${bm.signal_detection.total_scenarios} नकली स्थितियाँ)`
                    )}
                  </h3>
                  {bm.signal_detection.note && (
                    <p className="text-slate-700">{getLang() === 'hi' ? SIGNAL_NOTE_HI : bm.signal_detection.note}</p>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="border-b border-slate-300 text-slate-600">
                        <tr>
                          <th className="py-2 pr-4 font-medium">{tr('Method', 'तरीका')}</th>
                          <th className="py-2 pr-4 font-medium">{tr('Precision', 'सटीकता (precision)')}</th>
                          <th className="py-2 pr-4 font-medium">{tr('Recall', 'पकड़ (recall)')}</th>
                          <th className="py-2 font-medium">{tr('False alarms', 'झूठी चेतावनियाँ')}</th>
                        </tr>
                      </thead>
                      <tbody className="tabular-nums">
                        {bm.signal_detection.methods.map((m: any) => (
                          <tr key={m.method} className="border-b border-slate-100">
                            <td className="py-2 pr-4 text-slate-900">{m.method}</td>
                            <td className="py-2 pr-4">{m.precision_pct}%</td>
                            <td className="py-2 pr-4">{m.recall_pct}%</td>
                            <td className="py-2">{m.false_discovery_pct}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <p className="text-slate-600">
                  {tr(`Tests run ${data.benchmarks_created_at}.`, `जाँच ${data.benchmarks_created_at} को चलाई गई।`)}
                </p>
              </>
            )}

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900">{tr('Data behind it', 'इसके पीछे का डेटा')}</h3>
              <ul className="list-disc space-y-1 pl-5 text-slate-700">
                <li>
                  {num(Number(csv.total_rows || 0))} {tr('medicines in the Indian list', 'दवाएँ भारतीय सूची में')}
                </li>
                <li>
                  {num(Number(csv.unique_brands || 0))} {tr('brand names', 'ब्रांड नाम')}
                </li>
                <li>
                  {num(Number(csv.fdc_rows || 0))} {tr('combination medicines', 'मिली-जुली दवाएँ')}
                </li>
                <li>
                  {num(Number(csv.meddra_unique_pts || 0))} {tr('standard symptom terms', 'लक्षणों के मानक शब्द')}
                </li>
              </ul>
            </div>

            {(priv.safeguards || []).length > 0 && (
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">{tr('Privacy safeguards in detail', 'निजता की सुरक्षा, विस्तार से')}</h3>
                <ul className="list-disc space-y-1 pl-5 text-slate-700">
                  {priv.safeguards.map((s: string, i: number) => (
                    <li key={s}>{getLang() === 'hi' ? SAFEGUARDS_HI[i] ?? s : s}</li>
                  ))}
                </ul>
              </div>
            )}

            {data.counting_rule && (
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">
                  {tr('How reports are counted for trends', 'रुझानों के लिए रिपोर्टें कैसे गिनी जाती हैं')}
                </h3>
                <p className="text-slate-700">{getLang() === 'hi' ? COUNTING_HI : data.counting_rule}</p>
              </div>
            )}
          </div>
        )}
      </details>
    </div>
  )
}
