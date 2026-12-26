import path from 'node:path';
import { fileURLToPath } from 'node:url';

import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type PluginOption } from 'vite';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

function createReactCompilerPreset() {
  const preset = reactCompilerPreset();
  if (preset.rolldown?.filter) {
    preset.rolldown.filter.code = /\/>|<\/|from\s*['"][^'"]*react/;
  }
  return preset;
}

export function createGlassReefAppViteConfig(options: {
  readonly appDir: string;
  readonly outDir: string;
  readonly devPort: number;
  readonly previewPort: number;
}) {
  return defineConfig(async () => {
    const plugins: PluginOption[] = [
      tailwindcss(),
      react(),
      await babel({
        cwd: repoRoot,
        presets: [createReactCompilerPreset()],
      }),
    ];

    if (process.env.HERMES_STATIC_ONLY !== '1') {
      const { glassreefRelayVitePlugin } = await import('./packages/glassreef-relay/src/vite-plugin.ts');
      plugins.push(glassreefRelayVitePlugin());
    }

    return {
      root: path.resolve(repoRoot, options.appDir),
      publicDir: path.resolve(repoRoot, 'public'),
      plugins,
      resolve: {
        alias: {
          '@glassreef/core': path.resolve(repoRoot, 'packages/glassreef-core/src'),
          '@glassreef/ui': path.resolve(repoRoot, 'packages/glassreef-ui/src'),
          '@glassreef/relay': path.resolve(repoRoot, 'packages/glassreef-relay/src'),
        },
      },
      server: {
        host: process.env.VITE_HOST ?? '127.0.0.1',
        port: options.devPort,
        allowedHosts: ['.orb.local', '.local', 'localhost', '127.0.0.1'],
        fs: {
          allow: [repoRoot],
        },
      },
      preview: {
        host: process.env.VITE_HOST ?? '127.0.0.1',
        port: options.previewPort,
        allowedHosts: ['.orb.local', '.local', 'localhost', '127.0.0.1'],
      },
      build: {
        outDir: path.resolve(repoRoot, options.outDir),
        emptyOutDir: true,
        sourcemap: false,
        target: 'es2022',
      },
    };
  });
}

export default createGlassReefAppViteConfig({
  appDir: 'apps/glassreef-web',
  outDir: 'dist-glassreef',
  devPort: 5173,
  previewPort: 4173,
});
