import React, { useState } from 'react'
import { ClipboardCheck, Search, Users, X } from 'lucide-react'
import { tr, useLang } from '../lib/lang'

export const WELCOME_DISMISSED_KEY = 'vigilrx.welcomeDismissed'

interface WelcomeStripProps {
  onStartReport: () => void
  onOpenCabinet: () => void
  onOpenLookup: () => void
}

function readDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(WELCOME_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

/** Non-blocking, dismissible first-visit welcome strip with quick navigation actions. */
export const WelcomeStrip: React.FC<WelcomeStripProps> = ({
  onStartReport,
  onOpenCabinet,
  onOpenLookup,
}) => {
  useLang()
  const [dismissed, setDismissed] = useState<boolean>(readDismissed)

  if (dismissed) return null

  function dismiss() {
    setDismissed(true)
    try {
      localStorage.setItem(WELCOME_DISMISSED_KEY, '1')
    } catch {
      // Private mode or blocked storage: keep dismissed for this session only.
    }
  }

  const actions = [
    {
      icon: ClipboardCheck,
      title: tr('Check a side effect', 'साइड इफ़ेक्ट जाँचें'),
      subtitle: tr('Type, speak, or pick from lists', 'लिखें, बोलें या सूची से चुनें'),
      onClick: () => {
        dismiss()
        onStartReport()
      },
    },
    {
      icon: Users,
      title: tr('Save family medicines', 'परिवार की दवाएँ सेव करें'),
      subtitle: tr('Spot duplicates & risky pairs', 'दोहरी दवा व जोखिम जाँचें'),
      onClick: () => {
        dismiss()
        onOpenCabinet()
      },
    },
    {
      icon: Search,
      title: tr('Look up a medicine', 'दवा की जानकारी देखें'),
      subtitle: tr('Ingredients & known side effects', 'सामग्री व जाने-पहचाने असर'),
      onClick: () => {
        dismiss()
        onOpenLookup()
      },
    },
  ]

  return (
    <section
      aria-labelledby="welcome-strip-heading"
      className="rounded-2xl border border-teal-200 bg-teal-50/70 p-3.5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="welcome-strip-heading" className="text-base font-semibold text-slate-900 sm:text-lg">
            {tr('New to VigilRx?', 'VigilRx पर नए हैं?')}
          </h2>
          <p className="text-xs text-slate-700 sm:text-sm">
            {tr(
              'No account needed. Your name and personal details are never saved on our server.',
              'कोई अकाउंट नहीं चाहिए। आपका नाम और निजी जानकारी हमारे सर्वर पर कभी सेव नहीं होती।'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-teal-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-teal-100/60 cursor-pointer"
        >
          <X className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <span>{tr('Got it', 'समझ गया')}</span>
        </button>
      </div>

      <div className="mt-3 grid gap-2 sm:mt-4 sm:grid-cols-3 sm:gap-2.5">
        {actions.map((action) => {
          const Icon = action.icon
          return (
            <button
              key={action.title}
              type="button"
              onClick={action.onClick}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-teal-200 bg-white p-2.5 text-left transition-colors hover:border-teal-400 hover:bg-teal-50/40 cursor-pointer sm:p-3.5"
            >
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#0F766E]" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-900">{action.title}</span>
                <span className="mt-0.5 block text-xs text-slate-600">{action.subtitle}</span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
