import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // pdf.js is only reached through a dynamic import (the résumé viewer), so
  // the dev server wouldn't find it until first use and would then reject
  // that first load while it re-optimised. Pre-bundle it up front instead.
  optimizeDeps: {
    include: ['pdfjs-dist'],
  },
})
