import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Same-origin relayer: the app calls /api/* and this proxy (or a Vercel rewrite in production)
// forwards it to the relayer. RELAYER_PROXY picks the target, e.g. the live-testnet relayer.
const relayerTarget = process.env.RELAYER_PROXY || 'http://127.0.0.1:8789';
const apiProxy = {
  '/api': { target: relayerTarget, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api/, '') },
};

// base './' + hash routing: the build runs from any path, including DeWEB onchain hosting.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        // ASCII-only, content-hashed names.
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: { port: 5173, host: '127.0.0.1', proxy: apiProxy },
  preview: { port: 4173, host: '127.0.0.1', proxy: apiProxy },
});
