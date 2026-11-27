import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function redirectRootToDashboard(): Plugin {
  return {
    name: 'redirect-root-to-dashboard',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/' || req.url === '') {
          res.statusCode = 302;
          res.setHeader('Location', '/dashboard/');
          res.end();
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: '/dashboard/',
  envDir: path.resolve(__dirname, '..'),
  plugins: [react(), tailwindcss(), redirectRootToDashboard()],
  server: {
    port: 5173,
    host: '0.0.0.0',
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
});
