export interface SaltComponent {
  display_name: string
  canonical_inn: string
  usan_name: string
  strength?: string | null
  strength_mg?: number | null
  bridge_applied: boolean
  bridge_source?: string | null
}

export interface DrugIdentityResult {
  query: string
  resolved_brand: string
  manufacturer?: string | null
  pack_size?: string | null
  is_discontinued: boolean
  identity_confidence:
    | 'exact_catalogue'
    | 'prefix_catalogue'
    | 'legacy_supplement'
    | 'fuzzy_confirm_required'
    | 'rxnorm_match'
    | 'unresolved'
  confidence_score: number
  needs_confirmation: boolean
  resolution_source: string
  salts: SaltComponent[]
}

export type FrequencyBand = 'very common' | 'common' | 'uncommon' | 'rare' | 'very rare' | 'postmarketing' | 'unknown'

export interface SaltProfile {
  salt: SaltComponent
  is_non_us_marketed: boolean
  drug_in_sider: boolean
  sider_reactions: { meddra_pt: string; frequency: string; band: FrequencyBand; kind?: 'symptom' | 'test' }[]
  openfda_label_found: boolean
  openfda_label_excerpt?: string | null
  openfda_label_retrieved_at?: string | null
  us_faers_top_reactions: { meddra_pt: string; count: number }[]
  us_faers_retrieved_at?: string | null
  us_faers_unavailable?: boolean
}

export interface DrugProfile {
  identity: DrugIdentityResult
  salt_profiles: SaltProfile[]
  cautions?: {
    rule_id: string
    condition: ConditionCode
    condition_label: string
    salts: string[]
    why: string
    go_now_if: string[]
  }[]
  ai_spelling_suggestion?: string | null
}

export interface DrugSearchCandidate {
  id: number
  name: string
  manufacturer?: string | null
  pack_size?: string | null
  is_discontinued: boolean
  source: string
  salts: SaltComponent[]
}

export interface DuplicateIngredientAlert {
  canonical_salt: string
  display_name: string
  brands: string[]
  combined_single_intake_mg?: number | null
  message: string
}

export interface ProvenanceItem {
  source: string
  evidence_type: string
  status: string
  detail: string
  retrieved_at?: string | null
  is_cached: boolean
}

export interface DrugSymptomComparison {
  canonical_salt: string
  display_salt: string
  meddra_pt: string
  drug_in_sider: boolean
  sider_matched: boolean
  sider_frequency?: string | null
  /** The label's own term when the match is through a related term ("Syncope"). */
  sider_label_term?: string | null
  openfda_label_status: 'matched' | 'not_found_by_matcher' | 'unavailable' | 'non_us_drug'
  openfda_label_snippet?: string | null
  /** The label says to stop the medicine / get help if this happens. */
  openfda_label_warning?: string | null
  openfda_label_warning_urgent?: boolean
  openfda_faers_count?: number | null
  faers_retrieved_at?: string | null
  provenance: ProvenanceItem[]
}

export interface SymptomCandidate {
  raw_phrase: string
  meddra_pt: string
  confidence: number
  match_method: string
  alternatives: string[]
}

export interface FollowUpPrompt {
  field_key: string
  question: string
  options: string[]
}

export interface ExtractionResponse {
  mode_used: string
  third_party_ai_used: boolean
  ai_disclosure: string
  medicines: {
    brand_or_name: string
    dose_text?: string | null
    role?: 'suspected' | 'concomitant' | 'previous' | null
    taken_for?: string | null
  }[]
  resolved_medicines: DrugIdentityResult[]
  symptoms: SymptomCandidate[]
  emergency_triggered: boolean
  emergency_matched_terms: string[]
  emergency_message?: string | null
  duplicate_alerts: DuplicateIngredientAlert[]
  onset_hint?: string | null
  intensity_hint?: string | null
  follow_up_questions: FollowUpPrompt[]
  medical_history_hints?: ConditionCode[]
  unmatched_symptoms?: { raw_phrase: string; suggestions: string[] }[]
  transcript?: string | null
  dechallenge_hint?: string | null
  serious_outcome_hint?: string | null
  concurrent_meds_hint?: string | null
  age_group_hint?: string | null
  city_hint?: string | null
  state_hint?: string | null
  ai_failed?: boolean
}

export type ConditionCode =
  | 'stomach_ulcer'
  | 'kidney_disease'
  | 'liver_disease'
  | 'asthma'
  | 'heart_disease'
  | 'pregnancy'

export interface ConditionRiskAlert {
  rule_id: string
  condition: ConditionCode
  condition_label: string
  salts: string[]
  medicine_group: string
  why: string
  matched_pts: string[]
  go_now_if: string[]
}

export interface DemoDataStatus {
  practice_reports: number
  real_reports: number
  controls_enabled: boolean
}

export interface PlaceList {
  states: { name: string; towns: string[] }[]
  other: string
}

export type PatientVerdict =
  | 'emergency'
  | 'see_doctor'
  | 'known'
  | 'known_uncommon'
  | 'known_unmeasured'
  | 'unexpected'
  | 'unknown'
export type OverallAdvice = 'emergency' | 'see_doctor_today' | 'see_doctor_soon' | 'monitor'

export interface SymptomTriageItem {
  meddra_pt: string
  expectedness:
    | 'listed_on_checked_labels'
    | 'not_in_label_present_in_faers'
    | 'not_found_in_checked_sources'
    | 'limited_international_reference'
    | 'reference_unavailable'
  seriousness: 'serious_medical_event' | 'undetermined' | 'non_serious'
  seriousness_basis?: string | null
  patient_intensity: 'mild' | 'moderate' | 'severe'
  urgency: 'immediate_emergency_care' | 'prompt_medical_review' | 'routine_monitoring'
  attributable_salts: string[]
  comparisons: DrugSymptomComparison[]
  patient_verdict?: PatientVerdict
  how_common?: 'very common' | 'common' | 'uncommon' | 'rare' | 'very rare' | 'postmarketing' | 'not measured' | null
  condition_risk_basis?: string | null
  /** "<medicine>: <label text>" when its label says to stop / get help if this happens. */
  label_warning?: string | null
  label_warning_urgent?: boolean
  /** The label's own term when it is listed only through a related term. */
  listed_as?: string | null
}

export interface SafetyReceiptResponse {
  report_id: string
  coarse_date: string
  privacy_notice: string
  emergency_triggered: boolean
  emergency_message?: string | null
  report_serious_outcome?: 'yes' | 'no' | 'unknown'
  resolved_medicines: DrugIdentityResult[]
  duplicate_alerts: DuplicateIngredientAlert[]
  symptom_triage: SymptomTriageItem[]
  provenance_summary: ProvenanceItem[]
  clinical_summary_text: string
  medical_history?: ConditionCode[]
  condition_alerts?: ConditionRiskAlert[]
  overall_advice?: OverallAdvice
  overall_advice_reasons?: string[]
}

export interface SignalRecord {
  signal_id: string
  canonical_salt: string
  display_salt: string
  meddra_pt: string
  cohort_label: string
  is_simulated_cohort: boolean
  report_count: number
  prr: number
  prr_ci_lower: number
  prr_ci_upper: number
  chi2_yates: number
  ror: number
  ror_ci_lower: number
  ror_ci_upper: number
  ic: number
  ic_025: number
  statistical_strength: 'strong' | 'moderate' | 'weak'
  clinical_completeness_pct: number
  clinical_completeness_label: 'high' | 'moderate' | 'limited'
  expectedness_status: string
  serious_known_count: number
  undetermined_count: number
  seriousness_share_pct?: number | null
  triage_priority: 'high' | 'medium' | 'low'
  priority_rule_reason: string
  top_city?: string | null
  top_age_group?: string | null
  cities_tested: number
  poisson_cluster_p?: number | null
  poisson_fdr_p?: number | null
  enrichment_ratio?: number | null
  contingency: { a: number; b: number; c: number; d: number; n_total: number }
}

export interface ComboSignalRecord {
  combo_id: string
  salt_a: string
  salt_b: string
  meddra_pt: string
  co_report_count: number
  prr_combo: number
  prr_a: number
  prr_b: number
  uplift_ratio: number
  ic_025_combo: number
  listed_on_a: boolean
  listed_on_b: boolean
  label: string
  cohort_label: string
}

export interface ObservatoryResponse {
  is_simulated_cohort: boolean
  cohort_banner: string
  counting_rule: string
  total_reports: number
  simulated_reports: number
  live_reports: number
  active_signals_count: number
  combo_signals_count: number
  geo_clusters_count: number
  signals: SignalRecord[]
  combo_signals: ComboSignalRecord[]
  geo_trends: {
    city: string
    state: string
    report_count: number
    serious_count: number
    serious_rate_pct: number
    serious_enrichment_vs_baseline: number
  }[]
  age_trends: {
    age_group: string
    suppressed: boolean
    report_count: number | null
    serious_count?: number
    serious_rate_pct: number | null
  }[]
  suppressed_cells_count: number
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    // Show the server's plain message, never raw JSON.
    const txt = await res.text()
    let message = ''
    try {
      const body = JSON.parse(txt)
      if (typeof body?.detail === 'string') message = body.detail
      else if (Array.isArray(body?.detail)) message = 'Some answers are missing or not valid. Please check the form.'
    } catch {
      message = ''
    }
    if (!message) {
      message =
        res.status === 429
          ? 'Too many tries in a short time. Please wait a minute and try again.'
          : res.status >= 500
            ? 'Our server had a problem. Please try again in a moment.'
            : 'Something went wrong. Please try again.'
    }
    throw new Error(message)
  }
  return res.json() as Promise<T>
}

export const api = {
  searchDrugs: (q: string) =>
    request<DrugSearchCandidate[]>(`/api/v1/drugs/search?q=${encodeURIComponent(q)}&limit=10`),
  resolveDrug: (q: string) =>
    request<DrugIdentityResult>(`/api/v1/drugs/resolve?q=${encodeURIComponent(q)}`),
  getDrugProfile: (q: string) => request<DrugProfile>(`/api/v1/drugs/profile?q=${encodeURIComponent(q)}`),
  searchSymptoms: (q: string) =>
    request<string[]>(`/api/v1/intake/symptoms/search?q=${encodeURIComponent(q)}&limit=12`),
  extractText: (text: string) =>
    request<ExtractionResponse>('/api/v1/intake/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }),
  getCapabilities: () => request<{ ai_reader: boolean; voice_upload: boolean }>('/api/v1/intake/capabilities'),
  /** States and their towns: the only values a report accepts. */
  getPlaces: () => request<PlaceList>('/api/v1/intake/places'),
  extractAudio: async (blob: Blob) => {
    const fd = new FormData()
    fd.append('audio', blob, 'recording.webm')
    fd.append('mime_type', blob.type || 'audio/webm')
    return request<ExtractionResponse>('/api/v1/intake/extract-audio', {
      method: 'POST',
      body: fd,
    })
  },
  precheckSafety: (medicines: string[], meddra_pts: string[], medical_history: ConditionCode[] = []) =>
    request<{
      resolved_medicines: DrugIdentityResult[]
      duplicate_alerts: DuplicateIngredientAlert[]
      emergency_triggered: boolean
      emergency_matched_terms: string[]
      emergency_message?: string | null
      condition_alerts?: ConditionRiskAlert[]
    }>('/api/v1/intake/check-safety-precheck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ medicines, meddra_pts, medical_history }),
    }),
  submitReport: (payload: any) =>
    request<SafetyReceiptResponse>('/api/v1/intake/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  getObservatory: (params: {
    cohort?: string
    drug?: string
    age_group?: string
    state?: string
    role_scope?: 'suspected' | 'all'
  }) => {
    const qs = new URLSearchParams()
    if (params.cohort) qs.set('cohort', params.cohort)
    if (params.drug && params.drug !== 'all') qs.set('drug', params.drug)
    if (params.age_group && params.age_group !== 'all') qs.set('age_group', params.age_group)
    if (params.state && params.state !== 'all') qs.set('state', params.state)
    if (params.role_scope) qs.set('role_scope', params.role_scope)
    return request<ObservatoryResponse>(`/api/v1/analytics/observatory?${qs.toString()}`)
  },
  getFilters: () =>
    request<{ drugs: string[]; states: string[]; age_groups: string[] }>('/api/v1/analytics/filters'),
  simulateBurst: () => request<{ inserted: number; brand: string; location: string }>('/api/v1/analytics/simulate-burst', { method: 'POST' }),
  resetDemoBurst: () => request<{ removed_burst_reports: number }>('/api/v1/analytics/reset-demo', { method: 'POST' }),
  getDemoData: () => request<DemoDataStatus>('/api/v1/analytics/demo-data'),
  loadDemoData: () => request<DemoDataStatus>('/api/v1/analytics/demo-data/load', { method: 'POST' }),
  addDemoData: (n = 50) =>
    request<DemoDataStatus & { added: number }>(`/api/v1/analytics/demo-data/add?n=${n}`, { method: 'POST' }),
  clearDemoData: () => request<DemoDataStatus & { removed: number }>('/api/v1/analytics/demo-data/clear', { method: 'POST' }),
  getValidationOverview: () => request<any>('/api/v1/validation/overview'),
}
