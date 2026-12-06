import React, { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { api } from '../lib/api'

const card = 'rounded-2xl border border-slate-200 bg-white p-6 sm:p-8'

const STEPS = [
  {
    title: 'You tell us what happened',
    text: 'Type or speak in English or Hindi, or pick from lists. Add the medicines you took and what you are feeling.',
  },
  {
    title: 'We check it against what is known',
    text: 'We find what is inside each medicine and check your symptoms against its known side effects. We also check your past illnesses and whether two medicines contain the same thing.',
  },
  {
    title: 'You get a clear answer',
    text: 'We tell you whether it is a known side effect and whether to see a doctor, and how soon. You also get a short report to show your doctor.',
  },
]

const SOURCES = [
  { name: 'List of medicines sold in India', what: 'Brand names and what is inside them.' },
  { name: 'SIDER 4.1', what: 'Known side effects from medicine labels, and how often they happen.' },
  { name: 'US medicine labels (openFDA)', what: 'The official side-effect lists on US labels.' },
  { name: 'US side-effect reports (FAERS)', what: 'How many times people in the US reported a problem.' },
  {
    name: 'Rules written for VigilRx',
    what: 'Emergency warning signs, and medicines that need extra care with some illnesses. These rules decide the advice.',
  },
]

const KEEP = [
  'The medicines and standard symptom terms',
  'Your answers to the questions, like when it started and how bad it was',
  'Age group (not your exact age)',
  'Town and state',
  'The week of the report (not the exact date)',
]
const NEVER_KEEP = [
  'Your name or phone number',
  'What you typed or said',
  'Voice recordings',
  'Your past illnesses',
]

const Pct: React.FC<{ label: string; value?: number; strong?: boolean }> = ({ label, value, strong }) => (
  <div className={`rounded-xl border p-4 ${strong ? 'border-teal-300 bg-teal-50' : 'border-slate-200'}`}>
    <div className="text-slate-700">{label}</div>
    <div className={`mt-1 text-2xl font-bold tabular-nums ${strong ? 'text-[#0B5E58]' : 'text-slate-900'}`}>
      {value ?? '—'}%
    </div>
  </div>
)

export const ValidationPage: React.FC = () => {
  const [data, setData] = useState<any>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    api
      .getValidationOverview()
      .then(setData)
      .catch(() => setFailed(true))
  }, [])

  const csv = data?.csv_audit || {}
  const priv = data?.privacy_audit || {}
  const bm = data?.benchmarks

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-8 sm:px-6 sm:py-10">
      <div className="space-y-3">
        <h1 className="text-3xl font-bold text-slate-900">How it works</h1>
        <p className="text-lg text-slate-700">
          VigilRx helps you check whether a problem after taking a medicine is a known side effect, and whether you
          should see a doctor.
        </p>
      </div>

      <section className={`${card} space-y-5`}>
        <h2 className="text-xl font-semibold text-slate-900">Three steps</h2>
        <ol className="space-y-5">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0F766E] text-lg font-bold text-white">
                {i + 1}
              </span>
              <div>
                <div className="text-lg font-semibold text-slate-900">{s.title}</div>
                <p className="mt-0.5 text-slate-700">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="space-y-3 rounded-2xl border-2 border-red-300 bg-red-50 p-6 sm:p-8">
        <h2 className="text-xl font-semibold text-red-950">What VigilRx is not</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-red-950">
          <li>It is not a doctor and does not diagnose illness.</li>
          <li>
            In an emergency, such as trouble breathing, swelling of the face or throat, or fainting, call{' '}
            <a href="tel:112" className="font-semibold underline">
              112
            </a>{' '}
            or go to the nearest hospital.
          </li>
          <li>Do not stop a medicine your doctor prescribed without asking them first.</li>
        </ul>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="text-xl font-semibold text-slate-900">Where the answers come from</h2>
        <ul className="divide-y divide-slate-200 border-y border-slate-200">
          {SOURCES.map((s) => (
            <li key={s.name} className="py-3">
              <div className="font-semibold text-slate-900">{s.name}</div>
              <div className="text-slate-700">{s.what}</div>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-xl font-semibold text-slate-900">Where AI is used</h2>
        <p className="text-slate-700">
          When you type or speak, Google’s Gemini service reads it and fills in the form for you. That is all it does.
          You can check and change everything it filled in.
        </p>
        <p className="text-slate-700">
          The advice itself, such as whether to see a doctor, comes from fixed rules and the sources above, never from
          the AI. If you choose “Pick from lists”, nothing is sent to Gemini.
        </p>
      </section>

      <section className={`${card} space-y-5`}>
        <h2 className="text-xl font-semibold text-slate-900">Your privacy</h2>
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900">What we keep</h3>
            <ul className="space-y-2">
              {KEEP.map((k) => (
                <li key={k} className="flex gap-2 text-slate-800">
                  <Check className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" />
                  {k}
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900">What we never keep</h3>
            <ul className="space-y-2">
              {NEVER_KEEP.map((k) => (
                <li key={k} className="flex gap-2 text-slate-800">
                  <X className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
                  {k}
                </li>
              ))}
            </ul>
          </div>
        </div>
        {data && !priv.audit_incomplete && (
          <p className={priv.zero_raw_text_verified ? 'text-[#0B5E58]' : 'text-red-800'}>
            {priv.zero_raw_text_verified
              ? 'Checked just now: our databases hold no typed text or voice.'
              : 'Our automatic check found a problem with stored data. Please tell the team.'}
          </p>
        )}
      </section>

      <details className={card}>
        <summary className="flex min-h-11 cursor-pointer items-center text-lg font-semibold text-slate-900">
          How well it works (test results)
        </summary>
        {failed && <p className="mt-3 text-slate-700">The test results could not be loaded.</p>}
        {!data && !failed && <p className="mt-3 text-slate-700">Loading…</p>}
        {data && (
          <div className="mt-5 space-y-8">
            {bm && (
              <>
                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">
                    Finding what is inside a medicine from its brand name ({bm.brand_resolution.total_queries} test names)
                  </h3>
                  <p className="text-slate-700">
                    Includes misspellings, combination medicines, old brands and US brands.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Pct label="Exact name match only" value={bm.brand_resolution.exact_baseline_pct} />
                    <Pct label="US RxNorm service only" value={bm.brand_resolution.rxnorm_only_pct} />
                    <Pct label="VigilRx" value={bm.brand_resolution.vigilrx_resolver_pct} strong />
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">Matching everyday words to medical terms</h3>
                  <p className="text-slate-700">{bm.symptom_normalization.note}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Pct
                      label={`Without AI: right on the first try (${bm.symptom_normalization.track_a_deterministic.total} phrases)`}
                      value={bm.symptom_normalization.track_a_deterministic.recall_at_1_pct}
                    />
                    <Pct
                      label={`With AI, Hinglish: right on the first try (${bm.symptom_normalization.track_b_gemini_pipeline.total} phrases)`}
                      value={bm.symptom_normalization.track_b_gemini_pipeline.recall_at_1_pct}
                      strong
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">
                    Spotting a real pattern without false alarms ({bm.signal_detection.total_scenarios} made-up scenarios)
                  </h3>
                  {bm.signal_detection.note && <p className="text-slate-700">{bm.signal_detection.note}</p>}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="border-b border-slate-300 text-slate-600">
                        <tr>
                          <th className="py-2 pr-4 font-medium">Method</th>
                          <th className="py-2 pr-4 font-medium">Precision</th>
                          <th className="py-2 pr-4 font-medium">Recall</th>
                          <th className="py-2 font-medium">False alarms</th>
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
                <p className="text-slate-600">Tests run {data.benchmarks_created_at}.</p>
              </>
            )}

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-900">Data behind it</h3>
              <ul className="list-disc space-y-1 pl-5 text-slate-700">
                <li>{Number(csv.total_rows || 0).toLocaleString()} medicines in the Indian list</li>
                <li>{Number(csv.unique_brands || 0).toLocaleString()} brand names</li>
                <li>{Number(csv.fdc_rows || 0).toLocaleString()} combination medicines</li>
                <li>{Number(csv.meddra_unique_pts || 0).toLocaleString()} standard symptom terms</li>
              </ul>
            </div>

            {(priv.safeguards || []).length > 0 && (
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">Privacy safeguards in detail</h3>
                <ul className="list-disc space-y-1 pl-5 text-slate-700">
                  {priv.safeguards.map((s: string) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            )}

            {data.counting_rule && (
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">How reports are counted for trends</h3>
                <p className="text-slate-700">{data.counting_rule}</p>
              </div>
            )}
          </div>
        )}
      </details>
    </div>
  )
}
