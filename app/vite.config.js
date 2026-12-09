import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// Enable React transforms and use Vite's default development/build behavior.
export default defineConfig({
  plugins: [react()],
})
