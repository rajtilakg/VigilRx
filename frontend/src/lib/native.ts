import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Preferences } from '@capacitor/preferences'
import { Share } from '@capacitor/share'
import { StatusBar, Style } from '@capacitor/status-bar'

/** True when running inside the Capacitor native iOS/Android shell. */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

/** Configure native status bar styling to match the VigilRx teal header. */
export async function initNativeShell(): Promise<void> {
  if (!isNativeApp()) return
  try {
    await StatusBar.setBackgroundColor({ color: '#0F766E' })
    await StatusBar.setStyle({ style: Style.Dark })
  } catch {
    // Ignore status bar errors on unsupported platforms/webviews.
  }
}

/** Register hardware back button handler; exits app when handler returns false. */
export function registerBackButton(handler: () => boolean): () => void {
  if (!isNativeApp()) return () => {}
  const promise = App.addListener('backButton', () => {
    if (!handler()) {
      void App.exitApp()
    }
  })
  return () => {
    void promise.then((h) => h.remove()).catch(() => {})
  }
}

/** Explicitly exit the Capacitor native app (no-op on web). */
export function exitNativeApp(): void {
  if (!isNativeApp()) return
  void App.exitApp()
}

/** Share plain text through the native share sheet. */
export async function nativeShareText(
  title: string,
  text: string
): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await Share.share({ title, text })
    return 'shared'
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : typeof (err as { message?: unknown } | null)?.message === 'string'
          ? String((err as { message: string }).message)
          : String(err ?? '')
    if (msg.toLowerCase().includes('cancel')) return 'cancelled'
    return 'failed'
  }
}

/** Write a JSON file to the app cache directory and open the native share sheet for it. */
export async function nativeSaveAndShareJson(fileName: string, jsonString: string): Promise<boolean> {
  try {
    await Filesystem.writeFile({
      path: fileName,
      data: jsonString,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    })
    const { uri } = await Filesystem.getUri({
      directory: Directory.Cache,
      path: fileName,
    })
    await Share.share({
      title: fileName,
      files: [uri],
    })
    return true
  } catch {
    return false
  }
}

/** Persist a key-value pair in native Preferences (no-op on web). */
export function prefSet(key: string, value: string): void {
  if (!isNativeApp()) return
  void Preferences.set({ key, value }).catch(() => {})
}

/** Read a value from native Preferences (returns null on web or error). */
export async function prefGet(key: string): Promise<string | null> {
  if (!isNativeApp()) return null
  try {
    const { value } = await Preferences.get({ key })
    return value
  } catch {
    return null
  }
}

/** Remove a key from native Preferences (no-op on web). */
export function prefRemove(key: string): void {
  if (!isNativeApp()) return
  void Preferences.remove({ key }).catch(() => {})
}
