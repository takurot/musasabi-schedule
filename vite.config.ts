import { cloudflare } from '@cloudflare/vite-plugin';
import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    cloudflare({
      persistState: {
        path: process.env.MUSASABI_LOCAL_STATE ?? '.wrangler/state',
      },
    }),
    react(),
    tailwind(),
  ],
});
