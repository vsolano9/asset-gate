// Builds the real Custom UI with @forge/bridge replaced by a mock that serves a recorded report.
import { defineConfig } from 'vite';
import react from '../../static/app/node_modules/@vitejs/plugin-react/dist/index.js';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({
  root: `${here}../../static/app`,
  base: './',
  plugins: [react()],
  resolve: { alias: { '@forge/bridge': `${here}bridge-mock.js` } },
  build: { outDir: `${here}dist`, emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
