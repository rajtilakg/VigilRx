import React, { useEffect, useRef } from 'react'
import { LogOut, X } from 'lucide-react'
import { tr } from '../lib/lang'
import { isNativeApp } from '../lib/native'

interface ExitConfirmModalProps {
  open: boolean
  onStay: () => void
  onLeave: () => void
}

export const ExitConfirmModal: React.FC<ExitConfirmModalProps> = ({ open, onStay, onLeave }) => {
  const stayBtnRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    stayBtnRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onStay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onStay])

  if (!open) return null

  const native = isNativeApp()

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exit-confirm-title"
      onClick={onStay}
    >
      <div
        className="relative w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onStay}
          aria-label={tr('Close', 'बंद करें')}
          className="absolute right-3.5 top-3.5 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E]">
            <LogOut className="h-5 w-5" />
          </div>
          <div className="min-w-0 pr-5">
            <h2 id="exit-confirm-title" className="text-lg font-semibold text-slate-900">
              {tr('Leave VigilRx?', 'VigilRx छोड़ें?')}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              {native
                ? tr(
                    'Are you sure you want to close VigilRx? Any unfinished report answers on this screen will be cleared.',
                    'क्या आप वाकई VigilRx बंद करना चाहते हैं? इस स्क्रीन पर अधूरे उत्तर हट जाएँगे।'
                  )
                : tr(
                    'Are you sure you want to leave this website? Any unfinished report answers will not be saved.',
                    'क्या आप वाकई इस वेबसाइट से बाहर जाना चाहते हैं? अधूरे रिपोर्ट उत्तर सेव नहीं होंगे।'
                  )}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onLeave}
            className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-300 cursor-pointer"
          >
            {native ? tr('Exit app', 'ऐप बंद करें') : tr('Leave website', 'वेबसाइट छोड़ें')}
          </button>
          <button
            ref={stayBtnRef}
            type="button"
            onClick={onStay}
            className="min-h-11 rounded-xl bg-[#0F766E] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#0D6660] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40 cursor-pointer"
          >
            {tr('Stay on VigilRx', 'यहीं रहें')}
          </button>
        </div>
      </div>
    </div>
  )
}
