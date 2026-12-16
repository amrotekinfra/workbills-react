import { lazy } from 'react'

const RELOAD_KEY = 'wb-chunk-reload'

export const isChunkLoadError = error =>
  /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|Unable to preload CSS/i.test(
    String(error?.message || error?.name || error || '')
  )

export function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      const mod = await importer()
      try { sessionStorage.removeItem(RELOAD_KEY) } catch { /* ignore */ }
      return mod
    } catch (firstError) {
      try {
        await new Promise(resolve => setTimeout(resolve, 250))
        const mod = await importer()
        try { sessionStorage.removeItem(RELOAD_KEY) } catch { /* ignore */ }
        return mod
      } catch (secondError) {
        if (isChunkLoadError(secondError) && typeof window !== 'undefined') {
          let alreadyReloaded = false
          try { alreadyReloaded = sessionStorage.getItem(RELOAD_KEY) === '1' } catch { /* ignore */ }
          if (!alreadyReloaded) {
            try { sessionStorage.setItem(RELOAD_KEY, '1') } catch { /* ignore */ }
            window.location.reload()
            return new Promise(() => {})
          }
        }
        throw secondError || firstError
      }
    }
  })
}
