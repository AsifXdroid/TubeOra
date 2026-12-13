/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Live Lab dev bridge base URL (e.g. http://127.0.0.1:1421).
   * Set only by `npm run dev:lab`; absent in production builds.
   */
  readonly VITE_TUBEORA_DEV_BRIDGE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
