import React, { useCallback, useEffect, useRef, useState } from 'react'
import { tr, useLang } from '../lib/lang'
import { isNativeApp } from '../lib/native'

const SPLASH_KEY = 'vigilrx.splashSeen'

function shouldShowSplash(): boolean {
  if (isNativeApp()) return true
  try {
    return sessionStorage.getItem(SPLASH_KEY) !== '1'
  } catch {
    return true
  }
}

export const LaunchSplash: React.FC = () => {
  useLang()

  const [visible, setVisible] = useState<boolean>(shouldShowSplash)
  const [exiting, setExiting] = useState(false)

  const exitingRef = useRef(false)
  const warmedRef = useRef(false)
  const fadeTimerRef = useRef<number | null>(null)
  const unmountTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current)
      fadeTimerRef.current = null
    }
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current)
      unmountTimerRef.current = null
    }
  }, [])

  const skip = useCallback(() => {
    if (exitingRef.current) return
    exitingRef.current = true
    clearTimers()
    setExiting(true)
    const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    unmountTimerRef.current = window.setTimeout(() => {
      setVisible(false)
    }, reduced ? 200 : 360)
  }, [clearTimers])

  useEffect(() => {
    if (!visible) return

    try {
      sessionStorage.setItem(SPLASH_KEY, '1')
    } catch {
      // Private mode or restricted storage
    }

    if (!warmedRef.current) {
      warmedRef.current = true
      const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
      fetch(`${base}/api/v1/health`).catch(() => {})
    }

    const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const fadeDelay = reduced ? 400 : 1850
    const unmountDelay = reduced ? 650 : 2250

    fadeTimerRef.current = window.setTimeout(() => {
      exitingRef.current = true
      setExiting(true)
    }, fadeDelay)

    unmountTimerRef.current = window.setTimeout(() => {
      setVisible(false)
    }, unmountDelay)

    return clearTimers
  }, [visible, clearTimers])

  if (!visible) return null

  return (
    <div
      role="status"
      aria-label="VigilRx"
      onClick={skip}
      style={{
        background: 'radial-gradient(circle at 50% 42%, #115E59 0%, #093433 54%, #041D1D 100%)',
      }}
      className={`no-print fixed inset-0 z-50 flex flex-col items-center justify-center select-none transition-all duration-350 ease-out cursor-pointer ${
        exiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      <div className="relative flex items-center justify-center">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-24 w-24 rounded-[28px] border border-teal-300/30 vrx-ring-1"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-24 w-24 rounded-[28px] border border-teal-300/30 vrx-ring-2"
        />

        <div className="h-24 w-24 rounded-[26px] border border-white/25 bg-gradient-to-br from-[#149187] via-[#0F766E] to-[#0A4F4A] shadow-[0_20px_50px_rgba(0,0,0,0.45)] overflow-hidden relative flex items-center justify-center vrx-emblem-anim">
          <svg
            aria-hidden="true"
            viewBox="0 0 48 48"
            className="h-12 w-12 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.22)]"
            fill="currentColor"
          >
            <path d="M21 7h6a3 3 0 0 1 3 3v8h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3h-8v8a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3v-8h-8a3 3 0 0 1-3-3v-6a3 3 0 0 1 3-3h8v-8a3 3 0 0 1 3-3Z" />
          </svg>

          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-[-20%] left-0 w-1/2 bg-gradient-to-r from-transparent via-white/75 to-transparent vrx-sheen-bar"
          />
        </div>

        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute -top-2 -right-2 h-6 w-6 text-white drop-shadow-[0_0_8px_rgba(255,255,255,0.85)] vrx-glint-star"
          fill="currentColor"
        >
          <path d="M12 1C12.6 8.6 15.4 11.4 23 12C15.4 12.6 12.6 15.4 12 23C11.4 15.4 8.6 12.6 1 12C8.6 11.4 11.4 8.6 12 1Z" />
        </svg>
      </div>

      <div className="mt-6 text-3xl font-bold text-white vrx-wordmark-anim">VigilRx</div>
      <div aria-hidden="true" className="mt-2.5 h-px w-10 bg-teal-300/40 vrx-sub-anim" />
      <p className="mt-2.5 text-sm font-medium tracking-wide text-teal-100/90 vrx-sub-anim">
        {tr('Medicine safety companion', 'दवा सुरक्षा सहायक')}
      </p>
    </div>
  )
}
