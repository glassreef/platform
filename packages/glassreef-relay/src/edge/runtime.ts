/**
 * Edge configuration and the long-lived objects built from it.
 *
 * The edge is opt-in: with `GLASSREEF_EDGE_OIDC_ISSUER` unset nothing here runs and the relay behaves as
 * before. Once the issuer is set, the other three settings are mandatory and a missing one stops
 * the process, because a half-configured edge would silently leave routes unauthenticated.
 */

import fs from 'node:fs';
import { createEdgeAssertionSigner, type EdgeAssertionSigner } from './assertion.js';
import { EdgeDirectory } from './directory.js';
import { EdgeConfigError, EdgeError } from './errors.js';
import { OidcVerifier } from './oidc.js';
import { SocketTicketStore } from './socket-tickets.js';

export interface EdgeConfig {
  readonly issuer: string;
  readonly audience: string;
  readonly signingKeyDir: string;
  /** SQLite file path for the directory (`:memory:` in tests). */
  readonly directoryLocation: string;
  /** Optional private address for the issuer's keys (`GLASSREEF_EDGE_OIDC_JWKS_URL`). */
  readonly jwksUrl?: string;
  /** Optional scopes the web client should request (`GLASSREEF_EDGE_OIDC_SCOPES`). */
  readonly scopes?: string;
}

export interface EdgeRuntime {
  readonly config: EdgeConfig;
  readonly verifier: OidcVerifier;
  readonly directory: EdgeDirectory;
  readonly signer: EdgeAssertionSigner;
  readonly tickets: SocketTicketStore;
  /** Reads a workspace's Hermes service token from its `env:` / `file:` reference. */
  resolveServiceToken(ref: string): string | null;
  close(): void;
}

export interface EdgeRuntimeOverrides {
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly env?: NodeJS.ProcessEnv;
}

function readSetting(env: NodeJS.ProcessEnv, name: string): string {
  return (env[name] ?? '').trim();
}

/** Returns `null` when the edge is off, the parsed config when it is fully set, and throws otherwise. */
export function loadEdgeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): EdgeConfig | null {
  const issuer = readSetting(env, 'GLASSREEF_EDGE_OIDC_ISSUER');
  const audience = readSetting(env, 'GLASSREEF_EDGE_OIDC_AUDIENCE');
  const signingKeyDir = readSetting(env, 'GLASSREEF_EDGE_SIGNING_KEY_DIR');
  const directoryUrl = readSetting(env, 'GLASSREEF_EDGE_DIRECTORY_URL');

  if (!issuer) {
    const stray = [
      ['GLASSREEF_EDGE_OIDC_AUDIENCE', audience],
      ['GLASSREEF_EDGE_SIGNING_KEY_DIR', signingKeyDir],
      ['GLASSREEF_EDGE_DIRECTORY_URL', directoryUrl],
    ].filter(([, value]) => value)
      .map(([name]) => name);
    if (stray.length > 0) {
      throw new EdgeConfigError(
        `${stray.join(', ')} set without GLASSREEF_EDGE_OIDC_ISSUER. Set the issuer to turn the edge on, or remove them.`,
      );
    }
    return null;
  }

  const missing = [
    ['GLASSREEF_EDGE_OIDC_AUDIENCE', audience],
    ['GLASSREEF_EDGE_SIGNING_KEY_DIR', signingKeyDir],
    ['GLASSREEF_EDGE_DIRECTORY_URL', directoryUrl],
  ].filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new EdgeConfigError(`GLASSREEF_EDGE_OIDC_ISSUER is set but ${missing.join(', ')} is missing.`);
  }

  if (/^postgres(ql)?:\/\//i.test(directoryUrl)) {
    throw new EdgeConfigError('GLASSREEF_EDGE_DIRECTORY_URL: a Postgres directory is not supported yet. Use a SQLite file path.');
  }
  const directoryLocation = directoryUrl.replace(/^sqlite:(\/\/)?/i, '');
  if (!directoryLocation || directoryLocation === ':memory:') {
    throw new EdgeConfigError('GLASSREEF_EDGE_DIRECTORY_URL must be a SQLite file path.');
  }

  const jwksUrl = readSetting(env, 'GLASSREEF_EDGE_OIDC_JWKS_URL');
  const scopes = readSetting(env, 'GLASSREEF_EDGE_OIDC_SCOPES').split(/\s+/).filter(Boolean);
  if (scopes.length > 0) {
    if (!scopes.includes('openid') || scopes.some((s) => !/^[\x21\x23-\x5B\x5D-\x7E]{1,64}$/.test(s))) {
      throw new EdgeConfigError('GLASSREEF_EDGE_OIDC_SCOPES must be space-separated scope names that include "openid".');
    }
  }

  return {
    issuer,
    audience,
    signingKeyDir,
    directoryLocation,
    ...(jwksUrl ? { jwksUrl } : {}),
    ...(scopes.length > 0 ? { scopes: scopes.join(' ') } : {}),
  };
}

export function createEdgeRuntime(config: EdgeConfig, overrides: EdgeRuntimeOverrides = {}): EdgeRuntime {
  const env = overrides.env ?? process.env;
  let verifier: OidcVerifier;
  try {
    verifier = new OidcVerifier({
      issuer: config.issuer,
      audience: config.audience,
      ...(config.jwksUrl ? { jwksUrl: config.jwksUrl } : {}),
      ...(overrides.fetchImpl ? { fetchImpl: overrides.fetchImpl } : {}),
      ...(overrides.now ? { now: overrides.now } : {}),
    });
  } catch (err) {
    const detail = err instanceof EdgeError ? String(err.extra['detail'] ?? err.code) : String(err);
    throw new EdgeConfigError(`GLASSREEF_EDGE_OIDC_ISSUER / GLASSREEF_EDGE_OIDC_AUDIENCE / GLASSREEF_EDGE_OIDC_JWKS_URL: ${detail}`);
  }
  const signer = createEdgeAssertionSigner({
    keyDir: config.signingKeyDir,
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  let directory: EdgeDirectory;
  try {
    directory = new EdgeDirectory(config.directoryLocation, overrides.now ? { now: overrides.now } : undefined);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new EdgeConfigError(`GLASSREEF_EDGE_DIRECTORY_URL could not be opened: ${detail}`);
  }
  const tickets = new SocketTicketStore(overrides.now ? { now: overrides.now } : undefined);

  return {
    config,
    verifier,
    directory,
    signer,
    tickets,
    resolveServiceToken(ref: string): string | null {
      try {
        if (ref.startsWith('env:')) {
          const value = (env[ref.slice('env:'.length)] ?? '').trim();
          return value || null;
        }
        if (ref.startsWith('file:')) {
          const value = fs.readFileSync(ref.slice('file:'.length), 'utf8').trim();
          return value || null;
        }
      } catch {
        return null;
      }
      return null;
    },
    close(): void {
      directory.close();
    },
  };
}

/** Builds the edge from the environment, or returns `null` when it is switched off. */
export function createEdgeRuntimeFromEnv(env: NodeJS.ProcessEnv = process.env): EdgeRuntime | null {
  const config = loadEdgeConfigFromEnv(env);
  return config ? createEdgeRuntime(config, { env }) : null;
}
