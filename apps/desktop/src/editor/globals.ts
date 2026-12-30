// Must be imported before any @excalidraw/excalidraw module evaluates (see main.tsx).
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string
    EXCALIDRAW_EXPORT_SOURCE?: string
  }
}

// Why: serializeAsJSON writes this as `source` when the file had none, instead of the page origin.
window.EXCALIDRAW_EXPORT_SOURCE = 'https://flowdraw.app'
// Excalidraw resolves fonts against this (public/excalidraw-assets/fonts); no CDN is ever used.
window.EXCALIDRAW_ASSET_PATH = new URL('excalidraw-assets/', document.baseURI).href

export {}
