/**
 * Atomic `agentgateway.yaml` hot-reload writer.
 *
 * Writing to a sibling temp file and atomically renaming triggers `agentgateway`'s
 * file-watch hot reload with zero Hermes container restarts.
 */

import fs from 'node:fs';
import path from 'node:path';

export function writeAgentgatewayConfigAtomic(targetPath: string, yamlContent: string): void {
  const resolved = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, yamlContent, { encoding: 'utf8', mode: 0o644 });
  fs.renameSync(tmpPath, resolved);
}

/**
 * Atomically writes a provider LLM API key to `<keysDir>/<provider>.key` (`0600`).
 * `agentgateway.dev` watches `backendAuth.key.file` and hot-reloads the key with zero restarts.
 */
export function writeGatewaySecretKeyAtomic(
  keysDir: string,
  provider: string,
  apiKey: string,
  mode = 0o640,
): string {
  const safeProvider = provider.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeProvider) {
    throw new Error('Invalid provider name for gateway key file.');
  }
  const resolvedDir = path.resolve(keysDir);
  fs.mkdirSync(resolvedDir, { recursive: true });
  const targetPath = path.join(resolvedDir, `${safeProvider}.key`);
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, apiKey.trim(), { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, targetPath);
  return targetPath;
}
