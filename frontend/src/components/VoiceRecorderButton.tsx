import { getLang, tr } from '../lib/lang'
import React, { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'

// Browser speech recognition (Chrome, Edge, Android Chrome, Safari). Not in every browser.
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((e: any) => void) | null
  onerror: ((e: any) => void) | null
  onend: (() => void) | null
}
const SpeechRecognitionCtor: (new () => Recognition) | undefined =
  typeof window !== 'undefined'
    ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
    : undefined

const LANGS = [
  { code: 'en-IN', label: 'English' },
  { code: 'hi-IN', label: 'हिन्दी' },
] as const

const MAX_SECONDS = 120

interface VoiceRecorderButtonProps {
  /** Called as the person speaks, with everything heard so far in this recording. */
  onLiveText: (text: string) => void
  /** Called when recording stops. `blob` is null when only live text was captured. */
  onFinished: (blob: Blob | null, liveText: string) => void
  onRecordingChange?: (recording: boolean) => void
  /** Send the recording to the server for a better transcript (needs the AI reader). */
  recordAudio: boolean
  disabled?: boolean
}

export const VoiceRecorderButton: React.FC<VoiceRecorderButtonProps> = ({
  onLiveText,
  onFinished,
  onRecordingChange,
  recordAudio,
  disabled,
}) => {
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  // The spoken language starts as the app language; the person can change it for this recording.
  const [lang, setLang] = useState<(typeof LANGS)[number]['code']>(() => (getLang() === 'hi' ? 'hi-IN' : 'en-IN'))
  const [liveWorks, setLiveWorks] = useState(Boolean(SpeechRecognitionCtor))
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const recognitionRef = useRef<Recognition | null>(null)
  const activeRef = useRef(false)
  const finalTextRef = useRef('')
  const liveTextRef = useRef('')

  const canRecord = recordAudio && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  const available = canRecord || Boolean(SpeechRecognitionCtor)

  useEffect(() => {
    if (!recording) return
    const t = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [recording])

  useEffect(() => {
    if (recording && seconds >= MAX_SECONDS) stop()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds, recording])

  useEffect(() => () => cleanup(), [])

  const cleanup = () => {
    activeRef.current = false
    recognitionRef.current?.abort()
    recognitionRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }

  const startRecognition = () => {
    if (!SpeechRecognitionCtor) return
    const rec = new SpeechRecognitionCtor()
    rec.lang = lang
    rec.continuous = true
    rec.interimResults = true
    rec.onresult = (e: any) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0].transcript
        if (e.results[i].isFinal) finalTextRef.current = `${finalTextRef.current} ${piece}`.trim()
        else interim += piece
      }
      liveTextRef.current = `${finalTextRef.current} ${interim}`.trim()
      onLiveText(liveTextRef.current)
    }
    rec.onerror = (e: any) => {
      // Some phones cannot share the microphone between recording and live text.
      if (['audio-capture', 'not-allowed', 'service-not-allowed', 'network'].includes(e?.error)) {
        setLiveWorks(false)
        if (!canRecord) {
          setErrorMsg(tr('We could not use the microphone. Please type instead.', 'माइक्रोफ़ोन इस्तेमाल नहीं हो सका। कृपया लिखकर बताएँ।'))
          stop()
        }
      }
    }
    // Recognition stops by itself after a pause; keep it going while recording.
    rec.onend = () => {
      if (activeRef.current && recognitionRef.current === rec) {
        try {
          rec.start()
        } catch {
          /* already started */
        }
      }
    }
    recognitionRef.current = rec
    try {
      rec.start()
    } catch {
      setLiveWorks(false)
    }
  }

  const start = async () => {
    setErrorMsg(null)
    if (!available) {
      setErrorMsg(
        tr('Speaking is not available in this browser. Please type instead.', 'इस ब्राउज़र में बोलकर बताना उपलब्ध नहीं है। कृपया लिखकर बताएँ।')
      )
      return
    }
    finalTextRef.current = ''
    liveTextRef.current = ''
    chunksRef.current = []
    try {
      if (canRecord) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        streamRef.current = stream
        const recorder = new MediaRecorder(stream)
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunksRef.current.push(e.data)
        }
        recorder.onstop = () => {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
          const text = liveTextRef.current
          cleanup()
          onFinished(blob.size > 0 ? blob : null, text)
        }
        recorderRef.current = recorder
        recorder.start()
      }
      activeRef.current = true
      setLiveWorks(Boolean(SpeechRecognitionCtor))
      startRecognition()
      setSeconds(0)
      setRecording(true)
      onRecordingChange?.(true)
    } catch {
      cleanup()
      setErrorMsg(
        tr(
          'Microphone permission was not given. Please allow it, or type instead.',
          'माइक्रोफ़ोन की अनुमति नहीं मिली। अनुमति दें, या लिखकर बताएँ।'
        )
      )
    }
  }

  const stop = () => {
    if (!activeRef.current) return
    activeRef.current = false
    setRecording(false)
    onRecordingChange?.(false)
    recognitionRef.current?.stop()
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop() // onstop hands over the audio
      recorderRef.current = null
    } else {
      const text = liveTextRef.current
      cleanup()
      onFinished(null, text)
    }
  }

  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <div className="flex w-full flex-col items-start gap-2 sm:w-auto">
      <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto sm:gap-3">
        <button
          type="button"
          disabled={disabled || !available}
          onClick={recording ? stop : start}
          className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border-2 px-3.5 text-sm font-medium transition-colors cursor-pointer sm:min-h-12 sm:w-auto sm:px-4 sm:text-base ${
            recording
              ? 'border-red-300 bg-red-50 text-red-800'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
          } disabled:opacity-50`}
        >
          {recording ? <Square className="h-4 w-4 fill-current sm:h-5 sm:w-5" /> : <Mic className="h-4 w-4 sm:h-5 sm:w-5" />}
          <span>{recording ? tr(`Stop (${mmss})`, `रोकें (${mmss})`) : tr('Speak instead', 'बोलकर बताएँ')}</span>
        </button>
        {!recording && SpeechRecognitionCtor && (
          <div className="inline-flex items-center gap-2">
            <span id="voice-lang-label" className="text-xs font-medium text-slate-700 sm:text-sm">
              {tr('Speak in:', 'बोलने की भाषा:')}
            </span>
            <div className="inline-flex rounded-xl border border-slate-300 p-0.5 sm:p-1" role="radiogroup" aria-labelledby="voice-lang-label">
              {LANGS.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  role="radio"
                  aria-checked={lang === l.code}
                  onClick={() => setLang(l.code)}
                  className={`min-h-9 rounded-lg px-2.5 text-xs font-medium cursor-pointer sm:min-h-10 sm:px-3 sm:text-sm ${
                    lang === l.code ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {recording && (
        <p className="flex items-center gap-2 text-slate-800" aria-live="polite">
          <span className="relative flex h-3 w-3">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-red-600" />
          </span>
          {liveWorks
            ? tr('Listening. Your words appear in the box above as you speak.', 'सुन रहे हैं। आप जैसे बोलेंगे, शब्द ऊपर के बॉक्स में आते जाएँगे।')
            : tr(
                'Recording. Your words will appear in the box when you press Stop.',
                'रिकॉर्ड हो रहा है। “रोकें” दबाने पर आपके शब्द बॉक्स में आ जाएँगे।'
              )}
        </p>
      )}
      {errorMsg && <span className="text-amber-800">{errorMsg}</span>}
    </div>
  )
}
