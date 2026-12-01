/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEPLOYMENT?: string;
  readonly VITE_RPC_URL?: string;
  readonly VITE_RELAYER_URL?: string;
  readonly VITE_REPO_URL?: string;
  readonly VITE_DEWEB?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
