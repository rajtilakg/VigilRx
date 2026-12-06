import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { Header, NavTab } from './components/Header'
import { BottomNav } from './components/BottomNav'
import { ExitConfirmModal } from './components/ExitConfirmModal'
import { LaunchSplash } from './components/LaunchSplash'
import { OfflineBanner } from './components/OfflineBanner'
import { HomePage } from './pages/HomePage'
import type { ReportPrefill } from './pages/ReportIntakePage'
import { prefetchCoreData } from './lib/api'
import { tr, useLang } from './lib/lang'
import { exitNativeApp, initNativeShell, isNativeApp, registerBackButton } from './lib/native'

const ReportIntakePage = lazy(() =>
  import('./pages/ReportIntakePage').then((m) => ({ default: m.ReportIntakePage }))
)
const MyMedicinesPage = lazy(() =>
  import('./pages/MyMedicinesPage').then((m) => ({ default: m.MyMedicinesPage }))
)
const DrugLookupPage = lazy(() =>
  import('./pages/DrugLookupPage').then((m) => ({ default: m.DrugLookupPage }))
)
const ObservatoryPage = lazy(() =>
  import('./pages/ObservatoryPage').then((m) => ({ default: m.ObservatoryPage }))
)
const ValidationPage = lazy(() =>
  import('./pages/ValidationPage').then((m) => ({ default: m.ValidationPage }))
)

const PageFallback: React.FC = () => (
  <div className="mx-auto max-w-4xl px-4 py-16 text-center text-sm text-slate-500">
    {tr('Loading…', 'लोड हो रहा है…')}
  </div>
)

const VALID_TABS: ReadonlySet<NavTab> = new Set(['home', 'intake', 'cabinet', 'lookup', 'observatory', 'validation'])

export function App() {
  // Re-render every screen when EN | हिंदी changes.
  useLang()
  const [activeTab, setActiveTab] = useState<NavTab>('home')
  // A tab stays mounted after its first visit, so a result or half-filled form is still there on return.
  const [visited, setVisited] = useState<Set<NavTab>>(() => new Set<NavTab>(['home']))
  // "Report it" (lookup page) and "Report a problem" (My medicines) open the report form already filled in.
  const [prefill, setPrefill] = useState<ReportPrefill | null>(null)
  // "View live reports" on a receipt: open Safety trends on the real (live) reports (changes each click).
  const [liveFocus, setLiveFocus] = useState(0)
  // "Past reports" link on Report a problem: open My medicines and scroll to saved past reports.
  const [pastReportsFocus, setPastReportsFocus] = useState(0)
  const [showExitConfirm, setShowExitConfirm] = useState(false)

  const activeTabRef = useRef<NavTab>(activeTab)
  activeTabRef.current = activeTab
  const showExitRef = useRef(showExitConfirm)
  showExitRef.current = showExitConfirm
  const guardArmedRef = useRef(false)
  const exitingRef = useRef(false)

  // Arm a single browser history sentinel once the user interacts so Back from Home opens our modal.
  const ensureBackGuard = useCallback(() => {
    if (isNativeApp() || guardArmedRef.current) return
    guardArmedRef.current = true
    window.history.replaceState({ vigilrx: 'root', tab: 'home' }, '')
    window.history.pushState({ vigilrx: 'guard', tab: activeTabRef.current }, '')
  }, [])

  const openTabLocal = useCallback((tab: NavTab) => {
    setVisited((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)))
    setActiveTab(tab)
    window.scrollTo({ top: 0 })
  }, [])

  const selectTab = useCallback(
    (tab: NavTab) => {
      if (tab === activeTabRef.current) return
      if (!isNativeApp()) {
        ensureBackGuard()
        window.history.pushState({ vigilrx: 'tab', tab }, '')
      }
      openTabLocal(tab)
    },
    [ensureBackGuard, openTabLocal]
  )

  // Silently warm API data + lazy page chunks on idle so tab switches open instantly.
  useEffect(() => {
    prefetchCoreData()
    const timer = window.setTimeout(() => {
      void import('./pages/ReportIntakePage')
      void import('./pages/DrugLookupPage')
      void import('./pages/ObservatoryPage')
      void import('./pages/MyMedicinesPage')
    }, 700)
    return () => window.clearTimeout(timer)
  }, [])

  // Native Android hardware Back button: step back to Home first, then confirm before exiting.
  useEffect(() => {
    void initNativeShell()
    return registerBackButton(() => {
      if (showExitRef.current) {
        setShowExitConfirm(false)
        return true
      }
      if (activeTabRef.current !== 'home') {
        openTabLocal('home')
        return true
      }
      setShowExitConfirm(true)
      return true
    })
  }, [openTabLocal])

  // Web browser Back button: step back through visited tabs, then ask confirmation in-page before leaving.
  useEffect(() => {
    if (isNativeApp()) return

    if (!window.history.state?.vigilrx) {
      window.history.replaceState({ vigilrx: 'root', tab: 'home' }, '')
    }

    const onFirstGesture = () => {
      ensureBackGuard()
    }
    window.addEventListener('pointerdown', onFirstGesture, { once: true, capture: true })
    window.addEventListener('keydown', onFirstGesture, { once: true, capture: true })

    const onPopState = (event: PopStateEvent) => {
      if (exitingRef.current) return
      const st = event.state as { vigilrx?: string; tab?: NavTab } | null
      if (st?.vigilrx === 'tab' && st.tab && VALID_TABS.has(st.tab)) {
        setShowExitConfirm(false)
        openTabLocal(st.tab)
        return
      }
      if (st?.vigilrx === 'guard') {
        setShowExitConfirm(false)
        openTabLocal('home')
        return
      }
      // Reached root (or left our stack): re-push guard so we stay on the page and show our confirmation modal.
      window.history.pushState({ vigilrx: 'guard', tab: activeTabRef.current }, '')
      setShowExitConfirm(true)
    }

    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture, { capture: true })
      window.removeEventListener('keydown', onFirstGesture, { capture: true })
      window.removeEventListener('popstate', onPopState)
    }
  }, [ensureBackGuard, openTabLocal])

  const handleConfirmLeave = useCallback(() => {
    setShowExitConfirm(false)
    if (isNativeApp()) {
      exitNativeApp()
      return
    }
    exitingRef.current = true
    // Skip past both our 'guard' and 'root' entries back to the browser's previous page / new tab.
    window.history.go(-2)
  }, [])

  // Charts measure their box; a tab that was hidden needs them to measure again once it is shown.
  useEffect(() => {
    const id = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
    return () => cancelAnimationFrame(id)
  }, [activeTab])

  const pane = (tab: NavTab, node: React.ReactNode) =>
    visited.has(tab) ? (
      <div hidden={activeTab !== tab} key={tab}>
        <Suspense fallback={<PageFallback />}>{node}</Suspense>
      </div>
    ) : null

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A]">
      <LaunchSplash />
      <ExitConfirmModal
        open={showExitConfirm}
        onStay={() => setShowExitConfirm(false)}
        onLeave={handleConfirmLeave}
      />
      <Header activeTab={activeTab} onSelectTab={selectTab} />
      <OfflineBanner />
      <main className="pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] md:pb-16">
        {pane('home', <HomePage onNavigate={selectTab} />)}
        {pane(
          'intake',
          <ReportIntakePage
            prefill={prefill}
            onPrefillUsed={() => setPrefill(null)}
            onViewTrends={() => {
              setLiveFocus((n) => n + 1)
              selectTab('observatory')
            }}
            onOpenCabinet={() => selectTab('cabinet')}
            onOpenLookup={() => selectTab('lookup')}
            onOpenPastReports={() => {
              setPastReportsFocus((n) => n + 1)
              selectTab('cabinet')
            }}
          />
        )}
        {pane(
          'cabinet',
          <MyMedicinesPage
            focusPastReports={pastReportsFocus}
            onReport={(p) => {
              setPrefill(p)
              selectTab('intake')
            }}
          />
        )}
        {pane(
          'lookup',
          <DrugLookupPage
            onReport={(brand) => {
              setPrefill({ medicines: [{ brand, role: 'suspected' }] })
              selectTab('intake')
            }}
          />
        )}
        {pane('observatory', <ObservatoryPage liveFocus={liveFocus} active={activeTab === 'observatory'} />)}
        {pane(
          'validation',
          <ValidationPage
            onTryScenario={(description, id) => {
              setPrefill({ source: `Test scenario ${id}`, narrative: description, medicines: [] })
              selectTab('intake')
            }}
          />
        )}
      </main>
      <BottomNav activeTab={activeTab} onSelectTab={selectTab} />
    </div>
  )
}

export default App
