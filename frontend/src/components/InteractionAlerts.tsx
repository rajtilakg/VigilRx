import React from 'react'
import { AlertTriangle } from 'lucide-react'
import type { DrugInteractionAlert, InteractionSeverity } from '../lib/api'
import { listWords, plainSymptom } from '../lib/plainLanguage'
import { getLang, tr } from '../lib/lang'

type SeverityWords = { badge: string; advice: string; doctor: string; box: string; icon: string; chip: string }

/** Plain words for the two severity tiers of the fixed interaction rule table (read in the chosen language). */
export const INTERACTION_SEVERITY: Record<InteractionSeverity, SeverityWords> = {
  get avoid_or_urgent_doctor() {
    return {
      badge: tr('Usually not taken together', 'आम तौर पर साथ नहीं ली जातीं'),
      advice: tr(
        'Speak to a doctor before the next dose. Don’t stop a prescribed medicine on your own.',
        'अगली खुराक से पहले डॉक्टर से बात करें। डॉक्टर की लिखी दवा अपने-आप बंद न करें।'
      ),
      doctor: tr('Avoid / urgent review', 'बचें / तुरंत जाँच'),
      box: 'border-red-300 border-l-8 border-l-red-600 bg-red-50 text-red-950',
      icon: 'text-red-700',
      chip: 'bg-red-100 text-red-900',
    }
  },
  get use_with_doctor_guidance() {
    return {
      badge: tr('Only with a doctor’s advice', 'सिर्फ़ डॉक्टर की सलाह से'),
      advice: tr(
        'Ask the doctor or pharmacist whether taking both is planned, and how to take them safely.',
        'डॉक्टर या फ़ार्मासिस्ट से पूछें कि क्या दोनों दवाएँ साथ लेना तय है, और इन्हें सुरक्षित तरीके से कैसे लें।'
      ),
      doctor: tr('Use with monitoring', 'निगरानी के साथ दें'),
      box: 'border-orange-300 border-l-8 border-l-orange-600 bg-orange-50 text-orange-950',
      icon: 'text-orange-700',
      chip: 'bg-orange-100 text-orange-900',
    }
  },
}

/** "ibuprofen and warfarin" / "ibuprofen और warfarin" */
export const interactionPair = (a: DrugInteractionAlert) => `${listWords(a.salts_a)} ${tr('and', 'और')} ${listWords(a.salts_b)}`

const orWords = (items: string[]) =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join('; ')}; ${tr('or', 'या')} ${items[items.length - 1]}`

/** One risky pair, in plain words, with the warning signs to watch for. */
export const InteractionAlertBox: React.FC<{ alert: DrugInteractionAlert; showWatchFor?: boolean }> = ({
  alert,
  showWatchFor = true,
}) => {
  const sev = INTERACTION_SEVERITY[alert.severity]
  const hi = getLang() === 'hi'
  const watchFor = hi && alert.watch_for_hi?.length ? alert.watch_for_hi : alert.watch_for
  const signs = listWords(alert.matched_pts.map((p) => (hi ? plainSymptom(p) : plainSymptom(p).toLowerCase())))
  return (
    <div className={`rounded-xl border p-4 ${sev.box}`}>
      <div className="flex items-start gap-3">
        <AlertTriangle className={`mt-1 h-5 w-5 shrink-0 ${sev.icon}`} aria-hidden="true" />
        <div className="space-y-1.5">
          <p>
            <span className="font-semibold">
              {hi
                ? `${listWords(alert.brands)}: ${interactionPair(alert)} एक साथ।`
                : `${listWords(alert.brands)}: ${interactionPair(alert).toLowerCase()} together.`}
            </span>{' '}
            <span className={`ml-1 inline-block rounded-lg px-2 py-0.5 text-sm font-medium ${sev.chip}`}>{sev.badge}</span>
          </p>
          <p>{(hi && alert.why_hi) || alert.why}</p>
          {alert.matched_pts.length > 0 && (
            <p className="font-medium">
              {tr(`${signs} can be an early warning sign of this.`, `${signs} इसकी शुरुआती चेतावनी हो सकती है।`)}
            </p>
          )}
          <p>{sev.advice}</p>
          {showWatchFor && watchFor.length > 0 && (
            <p>
              {tr(
                `Get medical help quickly if there is: ${orWords(watchFor)}.`,
                `इनमें से कुछ भी हो तो जल्दी डॉक्टरी मदद लें: ${orWords(watchFor)}।`
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
