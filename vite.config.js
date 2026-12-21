import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === 'singlefile';

  if (isSingleFile) {
    return {
      plugins: [react()],
      define: {
        'process.env.NODE_ENV': JSON.stringify('production')
      },
      build: {
        outDir: 'dist',
        emptyOutDir: true,
        cssCodeSplit: false,
        assetsInlineLimit: 100000000,
        minify: 'esbuild',
        lib: {
          entry: 'src/main.jsx',
          name: 'ComparadorPortableApp',
          formats: ['iife'],
          fileName: () => 'app.iife.js'
        },
        rollupOptions: {
          output: {
            inlineDynamicImports: true,
            assetFileNames: (info) =>
              info.name && info.name.endsWith('.css') ? 'app.css' : 'assets/[name][extname]'
          }
        }
      }
    };
  }

  return {
    plugins: [react()],
    server: {
      port: 5173
    }
  };
});
