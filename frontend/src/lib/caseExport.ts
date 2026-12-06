// Client-side JSON exports for safety experts. Built only from structured fields the app already shows:
// no name, contact details, free text (what the person typed or said, typed doses) or exact dates.
import type { SafetyReceiptResponse, SignalRecord } from './api'
import { isNativeApp, nativeSaveAndShareJson } from './native'

export function downloadJson(fileName: string, data: unknown) {
  const json = JSON.stringify(data, null, 2)
  if (isNativeApp()) {
    void nativeSaveAndShareJson(fileName, json)
    return
  }
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadCsv(fileName: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n')
  if (isNativeApp()) {
    void nativeSaveAndShareJson(fileName, csv)
    return
  }
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const DE_IDENTIFIED_NOTE =
  'De-identified VigilRx case: no name, contact details, free text or exact dates. Coarse ISO week, age band and district only. ' +
  'Structured to map onto PvPI suspected-ADR fields; it is not an official E2B(R3) submission.'

export interface CaseContext {
  age_group?: string
  sex?: string
  district?: string
  state?: string
  onset_timing?: string
  dechallenge?: string
  concurrent_meds_flag?: string
  roles?: Record<string, string>
}

/** One report as a de-identified case record. */
export function buildCaseRecord(receipt: SafetyReceiptResponse, ctx: CaseContext) {
  const roleFor = (brand: string) => ctx.roles?.[brand.toLowerCase()] ?? null
  return {
    schema: 'vigilrx.case/1',
    note: DE_IDENTIFIED_NOTE,
    report_id: receipt.report_id,
    coarse_date: receipt.coarse_date,
    patient: {
      age_group: ctx.age_group ?? null,
      sex: ctx.sex && ctx.sex !== 'unknown' ? ctx.sex : null,
      district: ctx.district ?? null,
      state: ctx.state ?? null,
      medical_history: receipt.medical_history ?? [],
    },
    clinical_course: {
      onset_timing: ctx.onset_timing ?? null,
      dechallenge: ctx.dechallenge ?? null,
      other_regular_medicines: ctx.concurrent_meds_flag ?? null,
      hospital_or_emergency_care: receipt.report_serious_outcome ?? 'unknown',
      emergency_red_flag_triggered: receipt.emergency_triggered,
      triage_outcome: receipt.overall_advice ?? null,
    },
    medicines: receipt.resolved_medicines.map((m) => ({
      brand: m.resolved_brand,
      role: roleFor(m.resolved_brand),
      manufacturer: m.manufacturer ?? null,
      identity_confidence: m.identity_confidence,
      identity_source: m.resolution_source,
      ingredients: m.salts.map((s) => ({
        inn: s.canonical_inn,
        usan: s.usan_name,
        strength: s.strength ?? null,
        strength_mg: s.strength_mg ?? null,
      })),
    })),
    reactions: receipt.symptom_triage.map((t) => ({
      meddra_pt: t.meddra_pt,
      expectedness: t.expectedness,
      seriousness: t.seriousness,
      urgency: t.urgency,
      patient_intensity: t.patient_intensity,
      attributable_ingredients: t.attributable_salts,
      references: t.comparisons.map((c) => ({
        ingredient: c.canonical_salt,
        sider_listed: c.sider_matched,
        sider_frequency: c.sider_frequency ?? null,
        us_label_status: c.openfda_label_status,
        faers_count: c.openfda_faers_count ?? null,
      })),
      condition_risk_basis: t.condition_risk_basis ?? null,
      interaction_risk_basis: t.interaction_risk_basis ?? null,
    })),
    duplicate_alerts: receipt.duplicate_alerts.map((d) => ({
      ingredient: d.canonical_salt,
      brands: d.brands,
      combined_single_intake_mg: d.combined_single_intake_mg ?? null,
    })),
    interaction_alerts: (receipt.interaction_alerts ?? []).map((a) => ({
      rule_id: a.rule_id,
      severity: a.severity,
      ingredients_a: a.salts_a,
      ingredients_b: a.salts_b,
      brands: a.brands,
      related_reactions: a.matched_pts,
    })),
    condition_alerts: (receipt.condition_alerts ?? []).map((a) => ({
      rule_id: a.rule_id,
      condition: a.condition,
      ingredients: a.salts,
      related_reactions: a.matched_pts,
    })),
    sources_checked: Array.from(new Set(receipt.provenance_summary.map((p) => p.source))),
  }
}

/** One signal with the numbers behind it. */
export function buildSignalRecord(s: SignalRecord) {
  return {
    schema: 'vigilrx.signal/1',
    note:
      'Aggregate disproportionality signal from de-identified reports. Cells with fewer than 5 reports are never published. ' +
      'A signal is a reason for expert review, not proof of causation.',
    signal_id: s.signal_id,
    dataset: s.cohort_label,
    includes_practice_data: s.is_simulated_cohort,
    ingredient: { inn: s.canonical_salt, display: s.display_salt },
    meddra_pt: s.meddra_pt,
    contingency_2x2: {
      a_drug_with_event: s.contingency.a,
      b_drug_without_event: s.contingency.b,
      c_other_drugs_with_event: s.contingency.c,
      d_other_drugs_without_event: s.contingency.d,
      n_total: s.contingency.n_total,
    },
    disproportionality: {
      observed_count: s.report_count,
      expected_count: s.expected_count ?? null,
      prr: s.prr,
      prr_ci95: [s.prr_ci_lower, s.prr_ci_upper],
      prr_ci_log_width: s.prr_ci_log_width ?? null,
      chi2_yates: s.chi2_yates,
      ror: s.ror,
      ror_ci95: [s.ror_ci_lower, s.ror_ci_upper],
      ic: s.ic,
      ic_025: s.ic_025,
      pair_p_value: s.pair_p_value ?? null,
      fdr_q_value: s.fdr_q_value ?? null,
      pairs_tested: s.pairs_tested ?? null,
      strength: s.statistical_strength,
      evidence_stability: s.evidence_stability ?? null,
    },
    geographic_cluster: {
      top_district: s.top_city ?? null,
      districts_tested: s.cities_tested,
      hypergeometric_p: s.poisson_cluster_p ?? null,
      bh_fdr_p: s.poisson_fdr_p ?? null,
      enrichment_ratio: s.enrichment_ratio ?? null,
    },
    expectedness_status: s.expectedness_status,
    seriousness: {
      serious_share_pct: s.seriousness_share_pct ?? null,
      serious_count: s.serious_count ?? null,
      non_serious_count: s.non_serious_count ?? null,
      seriousness_known_count: s.serious_known_count,
      undetermined_count: s.undetermined_count,
    },
    completeness: {
      label: s.clinical_completeness_label,
      pct_with_onset_and_dechallenge: s.clinical_completeness_pct,
      pct_with_onset: s.onset_known_pct ?? null,
      pct_with_dechallenge: s.dechallenge_known_pct ?? null,
    },
    triage: { priority: s.triage_priority, rule: s.priority_rule_reason },
    top_age_group: s.top_age_group ?? null,
  }
}
