#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const outDir = resolve(root, 'dist-packages');
mkdirSync(outDir, { recursive: true });

const relayDistDir = resolve(root, 'packages/glassreef-relay/dist');
rmSync(relayDistDir, { recursive: true, force: true });

const tscBin = resolve(root, 'node_modules/.bin/tsc');

try {
  // Compile @glassreef/relay ESM JS + .d.ts so downstream Node 22+/26 consumers can import
  // `@glassreef/relay` directly from node_modules without Node type-stripping errors.
  execFileSync(
    tscBin,
    [
      '-p',
      resolve(root, 'tsconfig.server.json'),
      '--outDir',
      relayDistDir,
      '--declaration',
      '--declarationMap',
    ],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );

  const packages = ['packages/glassreef-core', 'packages/glassreef-ui', 'packages/glassreef-relay'];
  for (const pkgRel of packages) {
    const pkgDir = resolve(root, pkgRel);
    const out = execFileSync('npm', ['pack', '--pack-destination', outDir], {
      cwd: pkgDir,
      encoding: 'utf8',
    }).trim();
    console.log(`[pack:sdk] Packed ${pkgRel} -> ${out}`);
  }
} finally {
  rmSync(relayDistDir, { recursive: true, force: true });
}
