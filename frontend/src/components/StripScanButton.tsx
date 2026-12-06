import React, { useEffect, useRef, useState } from 'react'
import { Camera, CheckCircle2, ImageUp, RefreshCw, X } from 'lucide-react'
import { api, DrugIdentityResult, StripScanResponse } from '../lib/api'
import { listWords } from '../lib/plainLanguage'
import { errorText, getLang, tr } from '../lib/lang'

/** The server's message for each scan outcome, in the chosen language (the status is the source of truth). */
function scanMessage(r: StripScanResponse): string {
  const matchedAny = r.items.some((i) => i.identity.salts.length > 0)
  switch (r.status) {
    case 'ok':
      return matchedAny
        ? tr(
            'Please check each medicine below and add it only if it matches the strip.',
            'नीचे हर दवा जाँचें और उसे तभी जोड़ें जब वह पत्ती से मेल खाए।'
          )
        : tr(
            'We read the photo but could not match it to a medicine we know. Please type the name printed on the strip.',
            'हमने फ़ोटो पढ़ ली, लेकिन इसे किसी जानी-पहचानी दवा से नहीं मिला सके। पत्ती पर छपा नाम लिखें।'
          )
    case 'unreadable':
      return tr(
        'We could not read a medicine name in this photo. Try again in good light with the printed name in focus, or type the name instead.',
        'इस फ़ोटो में दवा का नाम नहीं पढ़ा जा सका। अच्छी रोशनी में, छपे नाम पर फ़ोकस करके फिर कोशिश करें, या नाम लिखें।'
      )
    case 'ai_unavailable':
      return tr(
        'Reading photos is not available right now. Please type the name printed on the strip instead.',
        'अभी फ़ोटो पढ़ना उपलब्ध नहीं है। पत्ती पर छपा नाम लिखें।'
      )
    default:
      return tr(
        'We could not read the photo just now. Please try again in a moment, or type the name printed on the strip.',
        'अभी फ़ोटो नहीं पढ़ी जा सकी। थोड़ी देर में फिर कोशिश करें, या पत्ती पर छपा नाम लिखें।'
      )
  }
}

const MAX_UPLOAD_BYTES = 6 * 1024 * 1024
const MAX_SIDE_PX = 1600

/**
 * Shrinks a phone photo before upload (smaller, faster, and strips camera metadata such as location).
 * Falls back to the original file when the browser cannot decode it (e.g. HEIC on a desktop browser).
 */
async function preparePhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (blob) return blob
  } catch {
    // Not decodable here: send the original if it is small enough.
  }
  return file
}

type ScanItem = StripScanResponse['items'][number]

/**
 * "Scan strip photo": reads the printed name from a photo of a medicine strip or box. Every medicine
 * found must be confirmed with "Yes, add it"; nothing is added automatically. Typing the name always
 * works as well.
 */
export const StripScanButton: React.FC<{
  onConfirm: (identity: DrugIdentityResult, item: ScanItem) => void
  className?: string
}> = ({ onConfirm, className }) => {
  const galleryInputRef = useRef<HTMLInputElement | null>(null)
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const [available, setAvailable] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraLoading, setCameraLoading] = useState(false)
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [result, setResult] = useState<StripScanResponse | null>(null)
  const [pending, setPending] = useState<ScanItem[]>([])
  const [added, setAdded] = useState<string[]>([])
  const [error, setError] = useState<unknown>(null)

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }

  useEffect(() => {
    api
      .getCapabilities()
      .then((c) => setAvailable(Boolean(c.strip_scan ?? c.ai_reader)))
      .catch(() => setAvailable(false))
    return () => stopCameraStream()
  }, [])

  const close = () => {
    setResult(null)
    setPending([])
    setAdded([])
    setError(null)
  }

  const closeCamera = () => {
    stopCameraStream()
    setCameraOpen(false)
    setCameraLoading(false)
  }

  const startCamera = async (mode: 'environment' | 'user') => {
    if (!navigator.mediaDevices?.getUserMedia) {
      // Fallback to native file input with capture="environment" if getUserMedia isn't supported
      nativeCameraInputRef.current?.click()
      return
    }
    stopCameraStream()
    setError(null)
    setCameraOpen(true)
    setCameraLoading(true)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => undefined)
      }
    } catch (e: any) {
      closeCamera()
      const name = String(e?.name || '')
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(
          new Error(
            tr(
              'Camera access was blocked. Allow camera permission in your browser/app settings, or use “Upload from gallery”.',
              'कैमरा अनुमति बंद है। ब्राउज़र/ऐप सेटिंग में कैमरा अनुमति दें, या “गैलरी से चुनें” उपयोग करें।'
            )
          )
        )
      } else {
        // E.g. no webcam detected on desktop -> fall back to file picker with capture
        nativeCameraInputRef.current?.click()
      }
    } finally {
      setCameraLoading(false)
    }
  }

  const uploadPreparedPhoto = async (photo: Blob) => {
    close()
    if (photo.size > MAX_UPLOAD_BYTES) {
      setError(
        new Error(
          tr(
            'This photo is too large. Please take a new photo, or type the name printed on the strip.',
            'यह फ़ोटो बहुत बड़ी है। नई फ़ोटो लें, या पत्ती पर छपा नाम लिखें।'
          )
        )
      )
      return
    }
    setBusy(true)
    try {
      const res = await api.scanStrip(photo)
      setResult(res)
      setPending(res.items)
    } catch (e) {
      setError(e ?? new Error(''))
    } finally {
      setBusy(false)
    }
  }

  const captureFromCamera = async () => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) return
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    closeCamera()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (blob) {
      await uploadPreparedPhoto(blob)
    } else {
      setError(new Error(tr('Could not capture photo. Please try again.', 'फ़ोटो नहीं ली जा सकी। फिर कोशिश करें।')))
    }
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) {
      close()
      setError(new Error(tr('Please choose a photo of the medicine strip or box.', 'दवा की पत्ती या डिब्बे की फ़ोटो चुनें।')))
      return
    }
    try {
      const photo = await preparePhoto(file)
      await uploadPreparedPhoto(photo)
    } finally {
      if (galleryInputRef.current) galleryInputRef.current.value = ''
      if (nativeCameraInputRef.current) nativeCameraInputRef.current.value = ''
    }
  }

  const decide = (item: ScanItem, yes: boolean) => {
    if (yes) {
      onConfirm(item.identity, item)
      setAdded((a) => [...a, item.identity.resolved_brand])
    }
    setPending((p) => p.filter((x) => x !== item))
  }

  return (
    <div className={`space-y-3 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          ref={nativeCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*,.heic,.heif"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <button
          type="button"
          disabled={busy || available === false}
          onClick={() => void startCamera(facingMode)}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-[#0F766E] bg-white px-4 font-medium text-[#0B5E58] hover:bg-teal-50 disabled:opacity-50 cursor-pointer"
        >
          <Camera className="h-5 w-5" aria-hidden="true" />
          {busy ? tr('Reading…', 'पढ़ रहे हैं…') : tr('Use camera', 'कैमरा खोलें')}
        </button>
        <button
          type="button"
          disabled={busy || available === false}
          onClick={() => galleryInputRef.current?.click()}
          className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <ImageUp className="h-5 w-5" aria-hidden="true" />
          {tr('Upload from gallery', 'गैलरी से चुनें')}
        </button>
        <span className="text-sm text-slate-600">
          {available === false
            ? tr('Reading photos is not available right now. Type the name instead.', 'अभी फ़ोटो पढ़ना उपलब्ध नहीं है। नाम लिखें।')
            : tr(
                'Scan or upload only the printed medicine pack, not a prescription.',
                'सिर्फ़ पत्ती या डिब्बे पर छपे नाम की फ़ोटो लें या अपलोड करें, पर्चे की नहीं।'
              )}
        </span>
      </div>

      {cameraOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={tr('Take photo of medicine strip', 'दवा की पत्ती की फ़ोटो लें')}
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-4 shadow-2xl sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 sm:text-lg">
                {tr('Point camera at the printed name', 'कैमरा छपे हुए नाम की ओर रखें')}
              </h3>
              <button
                type="button"
                onClick={closeCamera}
                aria-label={tr('Close camera', 'कैमरा बंद करें')}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="relative overflow-hidden rounded-xl bg-slate-950 aspect-[4/3]">
              <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
              {cameraLoading && (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-white/90">
                  {tr('Starting camera…', 'कैमरा शुरू हो रहा है…')}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === 'environment' ? 'user' : 'environment'
                  setFacingMode(next)
                  void startCamera(next)
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {tr('Switch camera', 'कैमरा बदलें')}
              </button>
              <button
                type="button"
                disabled={cameraLoading}
                onClick={() => void captureFromCamera()}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0F766E] px-5 text-sm font-semibold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                {tr('Capture & read', 'फ़ोटो लें')}
              </button>
            </div>
          </div>
        </div>
      )}

      {busy && (
        <p className="flex items-center gap-3 text-slate-700" aria-live="polite">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-[#0F766E]" />
          {tr('Reading the printed name. This can take a few seconds.', 'छपा नाम पढ़ रहे हैं। इसमें कुछ सेकंड लग सकते हैं।')}
        </p>
      )}

      {error != null && (
        <p className="text-red-800" role="alert">
          {errorText(
            error,
            'We could not read the photo just now. Please type the name printed on the strip.',
            'अभी फ़ोटो नहीं पढ़ी जा सकी। पत्ती पर छपा नाम लिखें।'
          )}
        </p>
      )}

      {result && (
        <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-4" aria-live="polite">
          <div className="flex items-start justify-between gap-3">
            <p className="text-slate-900">{scanMessage(result)}</p>
            <button
              type="button"
              onClick={close}
              aria-label={tr('Close photo results', 'फ़ोटो के नतीजे बंद करें')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {pending.map((item, i) => {
            const read = [item.printed_brand, item.printed_composition, item.printed_strength].filter(Boolean).join(' · ')
            const matched = item.identity.identity_confidence !== 'unresolved' && item.identity.salts.length > 0
            return (
              <div key={`${item.identity.resolved_brand}-${i}`} className="rounded-xl border border-amber-300 bg-white p-4">
                <p className="text-slate-700">
                  {tr('We read', 'हमने पढ़ा')}: “{read}”
                </p>
                {matched ? (
                  <>
                    <p className="mt-1 text-slate-900">
                      {getLang() === 'hi' ? (
                        <>
                          क्या यह <span className="font-semibold">{item.identity.resolved_brand}</span> है? इसमें{' '}
                          {listWords(item.identity.salts.map((s) => `${s.display_name}${s.strength ? ` ${s.strength}` : ''}`))}{' '}
                          है।
                        </>
                      ) : (
                        <>
                          Is it <span className="font-semibold">{item.identity.resolved_brand}</span>? It contains{' '}
                          {listWords(
                            item.identity.salts.map((s) => `${s.display_name.toLowerCase()}${s.strength ? ` ${s.strength}` : ''}`)
                          )}
                          .
                        </>
                      )}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => decide(item, true)}
                        className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#0F766E] px-5 font-semibold text-white hover:bg-[#0D655E] cursor-pointer"
                      >
                        {tr('Yes, add it', 'हाँ, जोड़ें')}
                      </button>
                      <button
                        type="button"
                        onClick={() => decide(item, false)}
                        className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        {tr('No, that’s wrong', 'नहीं, यह गलत है')}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-slate-900">
                      {tr(
                        'We could not match this to a medicine we know. Please type the name instead.',
                        'इसे किसी जानी-पहचानी दवा से नहीं मिला सके। नाम लिखें।'
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => decide(item, false)}
                      className="min-h-11 font-medium text-[#0F766E] underline cursor-pointer"
                    >
                      {tr('OK', 'ठीक है')}
                    </button>
                  </div>
                )}
              </div>
            )
          })}

          {added.length > 0 && (
            <p className="flex items-center gap-2 text-teal-900">
              <CheckCircle2 className="h-5 w-5 text-teal-700" aria-hidden="true" />
              {tr(`Added ${listWords(added)}.`, `${listWords(added)} जोड़ी गई।`)}
            </p>
          )}
          <p className="text-slate-600">
            {result.third_party_ai_used
              ? tr(
                  'Your photo was sent to Google Gemini only to read the printed medicine name. It was not saved.',
                  'आपकी फ़ोटो सिर्फ़ छपा हुआ दवा का नाम पढ़ने के लिए Google Gemini को भेजी गई। इसे सेव नहीं किया गया।'
                )
              : tr('Your photo was not sent anywhere and was not saved.', 'आपकी फ़ोटो कहीं नहीं भेजी गई और सेव नहीं की गई।')}
          </p>
        </div>
      )}
    </div>
  )
}
