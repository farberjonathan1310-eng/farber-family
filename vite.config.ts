import { defineConfig } from 'vite';
import { farberIconPlugin } from './farber-icon-plugin.ts';

export default defineConfig({
  base: '/',
  publicDir: 'public',
  plugins: [farberIconPlugin],
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: ['chrome87', 'edge88', 'firefox78', 'safari14'],
  },
});
