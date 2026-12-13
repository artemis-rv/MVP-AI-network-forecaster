import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    // reagraph pins an older three in its own node_modules; bundle and run a single copy.
    dedupe: ['three'],
    alias: {
      '@': `${import.meta.dirname}/src`,
    },
  },
})

