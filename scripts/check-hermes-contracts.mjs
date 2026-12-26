#!/usr/bin/env node
/**
 * Three-way Hermes wire contract verifier (`npm run check:contracts`):
 *
 * 1. Locked Tag Check (default): Verifies `builder-kit/hermes-contract-lock.json`
 *    against `hermes-agent` at `lock.hermesTag` (`v1.0.7`), checking SHA-256 digests
 *    (including `apps/shared/src/gateway-contract.openrpc.json` & `.generated.ts`),
 *    FastAPI `@router.*` decorators, and untyped Python response-dict invariants.
 * 2. Upstream Git Ref Drift (`--target <tag|HEAD|sha>`): Diffs the lockfile against
 *    any newer tag, canary, or commit in `hermes-agent`.
 * 3. Live Running Server Cross-Check (`--live <http(s)://host>`): Calls public
 *    `GET <host>/api/health` to read the exact `commit` SHA the running Hermes
 *    process booted from in memory, and checks whether that live commit drifted
 *    from our pinned contract lock!
 * 4. Lock Refresh (`--write <tag>`): Updates `hermes-contract-lock.json` to a new tag.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const lockPath = path.join(rootDir, 'builder-kit', 'hermes-contract-lock.json');

const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
if (
  lock.schemaVersion !== 1 ||
  typeof lock.hermesTag !== 'string' ||
  !/^[0-9a-f]{40}$/.test(lock.hermesCommit) ||
  typeof lock.watchedFiles !== 'object' ||
  !Array.isArray(lock.requiredRoutes)
) {
  process.stderr.write('Invalid builder-kit/hermes-contract-lock.json schema.\n');
  process.exit(1);
}

const args = process.argv.slice(2);
const targetIdx = args.indexOf('--target');
const liveIdx = args.indexOf('--live');
const writeIdx = args.indexOf('--write');
const writeTag = writeIdx >= 0 ? args[writeIdx + 1] : null;
const liveUrl = liveIdx >= 0 ? args[liveIdx + 1] : null;
let targetRef = writeTag ?? (targetIdx >= 0 ? args[targetIdx + 1] : lock.hermesTag);

if (liveUrl) {
  const cleanUrl = liveUrl.replace(/\/+$/, '');
  const healthRes = await fetch(`${cleanUrl}/api/health`, {
    headers: { Accept: 'application/json' },
  });
  if (!healthRes.ok) {
    process.stderr.write(
      `[check:contracts] Live probe GET ${cleanUrl}/api/health failed with HTTP ${healthRes.status}.\n`,
    );
    process.exit(1);
  }
  const health = await healthRes.json();
  process.stdout.write(
    `[check:contracts] Live server ${cleanUrl} booted from version=${health.version} displayVersion=${health.displayVersion ?? 'n/a'} commit=${health.commit ?? 'unknown'}\n`,
  );
  if (typeof health.commit === 'string' && /^[0-9a-f]{7,40}$/i.test(health.commit)) {
    targetRef = health.commit;
  } else {
    process.stderr.write(
      `[check:contracts] Live server did not report a git commit SHA in /api/health.\n`,
    );
    process.exit(1);
  }
}

const hermesRepo =
  process.env.HERMES_AGENT_REPO ?? path.resolve(rootDir, '..', 'hermes-agent');

if (!fs.existsSync(path.join(hermesRepo, '.git'))) {
  process.stdout.write(
    `[check:contracts] Lockfile schema valid (pinned ${lock.hermesTag} @ ${lock.hermesCommit.slice(0, 10)}). No local hermes-agent checkout at ${hermesRepo}; skipping git blob verification.\n`,
  );
  process.exit(0);
}

function gitShow(ref, relPath) {
  return execFileSync('git', ['-C', hermesRepo, 'show', `${ref}:${relPath}`], {
    maxBuffer: 32 * 1024 * 1024,
  });
}

const resolvedCommit = execFileSync(
  'git',
  ['-C', hermesRepo, 'rev-parse', `${targetRef}^{commit}`],
  { encoding: 'utf8' },
).trim();

if (writeTag) {
  const updatedHashes = {};
  for (const relPath of Object.keys(lock.watchedFiles)) {
    const buf = gitShow(writeTag, relPath);
    updatedHashes[relPath] = crypto.createHash('sha256').update(buf).digest('hex');
  }
  const updated = {
    ...lock,
    hermesTag: writeTag,
    hermesCommit: resolvedCommit,
    watchedFiles: updatedHashes,
  };
  fs.writeFileSync(lockPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  process.stdout.write(
    `[check:contracts] Updated lockfile to ${writeTag} (${resolvedCommit}).\n`,
  );
  process.exit(0);
}

const driftedFiles = [];
const missingRoutes = [];
const brokenInvariants = [];
const contentsByFile = new Map();

for (const [relPath, expectedSha] of Object.entries(lock.watchedFiles)) {
  try {
    const buf = gitShow(targetRef, relPath);
    contentsByFile.set(relPath, buf.toString('utf8'));
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    if (actualSha !== expectedSha) {
      driftedFiles.push({ relPath, expectedSha, actualSha });
    }
  } catch (err) {
    driftedFiles.push({
      relPath,
      expectedSha,
      actualSha: `MISSING (${err instanceof Error ? err.message : String(err)})`,
    });
  }
}

for (const route of lock.requiredRoutes) {
  const source = contentsByFile.get(route.file) ?? '';
  if (!source.includes(route.decorator)) {
    missingRoutes.push(`${route.file}: missing ${route.decorator}`);
  }
}

for (const inv of lock.requiredSourceInvariants ?? []) {
  const source = contentsByFile.get(inv.file) ?? '';
  if (!source.includes(inv.snippet)) {
    brokenInvariants.push(`${inv.file}: invariant broken (${inv.reason})`);
  }
}

if (targetRef === lock.hermesTag && resolvedCommit !== lock.hermesCommit) {
  process.stderr.write(
    `[check:contracts] Tag ${lock.hermesTag} moved! Expected ${lock.hermesCommit}, got ${resolvedCommit}.\n`,
  );
  process.exit(1);
}

if (driftedFiles.length > 0 || missingRoutes.length > 0 || brokenInvariants.length > 0) {
  process.stderr.write(
    `[check:contracts] Drift detected comparing lock (${lock.hermesTag}) against ${targetRef} (${resolvedCommit.slice(0, 10)}):\n`,
  );
  for (const d of driftedFiles) {
    process.stderr.write(`  - Modified contract file: ${d.relPath}\n`);
  }
  for (const m of missingRoutes) {
    process.stderr.write(`  - MISSING REQUIRED ROUTE: ${m}\n`);
  }
  for (const b of brokenInvariants) {
    process.stderr.write(`  - BROKEN SOURCE INVARIANT: ${b}\n`);
  }
  process.exit(1);
}

process.stdout.write(
  `[check:contracts] OK — all ${Object.keys(lock.watchedFiles).length} watched files, ${lock.requiredRoutes.length} routes, and ${(lock.requiredSourceInvariants ?? []).length} source invariants match hermes-agent ${targetRef} (${resolvedCommit.slice(0, 10)}).\n`,
);
