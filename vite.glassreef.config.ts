import { createGlassReefAppViteConfig } from './vite.config.ts';

export default createGlassReefAppViteConfig({
  appDir: 'apps/glassreef-web',
  outDir: 'dist-glassreef',
  devPort: 5174,
  previewPort: 4174,
});
