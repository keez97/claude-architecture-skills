/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_TILLPOINT_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
