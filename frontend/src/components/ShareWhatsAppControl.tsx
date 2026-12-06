import React, { useState } from 'react'
import { Check, ExternalLink, Share2 } from 'lucide-react'
import { getLang, tr, useLang } from '../lib/lang'
import { shareOrCopyText, whatsappUrl } from '../lib/shareText'

export interface ShareWhatsAppControlProps {
  getText: () => string
  title: string
  disabled?: boolean
  includeNicknameOption?: {
    checked: boolean
    onChange: (checked: boolean) => void
    nickname: string
  }
  compact?: boolean
}

type ShareStatus = 'shared' | 'copied' | 'failed' | null

export const ShareWhatsAppControl: React.FC<ShareWhatsAppControlProps> = ({
  getText,
  title,
  disabled = false,
  includeNicknameOption,
  compact = false,
}) => {
  useLang()
  const lang = getLang()
  const [status, setStatus] = useState<ShareStatus>(null)
  const [lastText, setLastText] = useState('')
  const [busy, setBusy] = useState(false)

  const handleShare = async () => {
    if (disabled || busy) return
    setBusy(true)
    try {
      const text = getText()
      setLastText(text)
      const result = await shareOrCopyText(text, title)
      if (result === 'cancelled') {
        setStatus(null)
      } else {
        setStatus(result)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="no-print flex flex-col gap-2" lang={lang}>
      <div className="flex flex-wrap items-center gap-3">
        {includeNicknameOption && (
          <label className="inline-flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 hover:bg-slate-100">
            <input
              type="checkbox"
              checked={includeNicknameOption.checked}
              onChange={(e) => {
                setStatus(null)
                includeNicknameOption.onChange(e.target.checked)
              }}
              className="h-4 w-4 rounded border-slate-300 accent-[#0F766E] cursor-pointer"
            />
            <span>
              {tr(
                `Include nickname (“${includeNicknameOption.nickname}”)`,
                `नाम शामिल करें (“${includeNicknameOption.nickname}”)`
              )}
            </span>
          </label>
        )}

        <button
          type="button"
          onClick={handleShare}
          disabled={disabled || busy}
          className={`inline-flex ${
            compact ? 'min-h-11 px-3.5 text-sm' : 'min-h-12 px-4'
          } items-center gap-2 rounded-xl border border-slate-300 bg-white font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer`}
        >
          <Share2 className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
          <span>{tr('Share / Copy for WhatsApp', 'WhatsApp पर शेयर / कॉपी करें')}</span>
        </button>
      </div>

      {status === 'shared' && (
        <p className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-800" aria-live="polite">
          <Check className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{tr('Shared!', 'शेयर हो गया!')}</span>
        </p>
      )}

      {(status === 'copied' || status === 'failed') && (
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-700" aria-live="polite">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            {status === 'copied' && <Check className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />}
            {status === 'copied'
              ? tr('Copied to clipboard.', 'क्लिपबोर्ड पर कॉपी हो गया।')
              : tr('Could not copy automatically.', 'अपने-आप कॉपी नहीं हो सका।')}
          </span>
          <a
            href={whatsappUrl(lastText)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#0F766E] underline font-semibold hover:text-[#0D655E]"
          >
            <span>{tr('Open WhatsApp', 'WhatsApp खोलें')}</span>
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
          </a>
        </p>
      )}
    </div>
  )
}
