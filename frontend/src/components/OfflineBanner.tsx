import React, { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { tr, useLang } from '../lib/lang'

/** Calm banner shown when the browser loses network connectivity. */
export const OfflineBanner: React.FC = () => {
  useLang()
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )

  useEffect(() => {
    const handleOnline = () => setOnline(true)
    const handleOffline = () => setOnline(false)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  if (online) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm font-medium text-amber-950"
    >
      <div className="mx-auto flex max-w-5xl items-center justify-center gap-2">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {tr(
            "You're offline. My medicines and saved past reports still work.",
            'आप ऑफ़लाइन हैं। मेरी दवाइयाँ और सेव रिपोर्टें फिर भी काम करेंगी।'
          )}
        </span>
      </div>
    </div>
  )
}
