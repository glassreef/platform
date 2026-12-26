/**
 * Operator CLI for the edge directory. Workspace provisioning is outside the edge's HTTP surface,
 * so creating a workspace and its first owner invitation happens here, on the host.
 *
 *   node dist-server/edge/cli.js create-workspace \
 *     --name "Acme Shop" --hermes-url http://glassreef-hermes:9120 \
 *     --token-ref env:ACME_HERMES_TOKEN [--connect-url http://glassreef-connect:8787] \
 *     [--id ws_acme] [--hermes-host 127.0.0.1:9120] --owner-email owner@example.com
 *
 *   --hermes-host sets the Host header sent to Hermes, for a Hermes bound to 127.0.0.1 that the
 *   relay reaches as host.docker.internal.
 *
 *   node dist-server/edge/cli.js update-workspace --workspace ws_acme [--hermes-url URL] [--hermes-host HOST:PORT]
 *
 *   node dist-server/edge/cli.js invite --workspace ws_acme --email a@example.com [--role member]
 *
 * Reads the directory location from `GLASSREEF_EDGE_DIRECTORY_URL`.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateHostHeader, validateTargetUrl } from '../relay.js';
import { EdgeDirectory, isEdgeRole } from './directory.js';

function parseFlags(args: readonly string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (!arg.startsWith('--')) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`Missing value for ${arg}`);
    }
    flags.set(arg.slice(2), value);
    i += 1;
  }
  return flags;
}

function required(flags: Map<string, string>, name: string): string {
  const value = flags.get(name)?.trim();
  if (!value) throw new Error(`--${name} is required`);
  return value;
}

export function runEdgeCli(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
  const [command, ...rest] = argv;
  const location = (env['GLASSREEF_EDGE_DIRECTORY_URL'] ?? '').trim().replace(/^sqlite:(\/\/)?/i, '');
  if (!location) throw new Error('GLASSREEF_EDGE_DIRECTORY_URL is not set');
  const flags = parseFlags(rest);
  const directory = new EdgeDirectory(location);
  try {
    if (command === 'create-workspace') {
      const hermesBaseUrl = validateTargetUrl(required(flags, 'hermes-url')).toString();
      const connectUrl = flags.get('connect-url');
      const hermesHost = flags.get('hermes-host');
      const workspace = directory.createWorkspace({
        ...(flags.has('id') ? { id: required(flags, 'id') } : {}),
        name: required(flags, 'name'),
        hermesBaseUrl,
        hermesServiceTokenRef: required(flags, 'token-ref'),
        connectBaseUrl: connectUrl ? validateTargetUrl(connectUrl).toString() : null,
        hermesHostHeader: hermesHost ? validateHostHeader(hermesHost) : null,
      });
      const invitation = directory.createInvitation(workspace.id, required(flags, 'owner-email'), 'owner');
      return JSON.stringify(
        {
          workspaceId: workspace.id,
          ownerInvitation: { email: invitation.email, token: invitation.token, expiresAt: invitation.expiresAt },
        },
        null,
        2,
      );
    }
    if (command === 'update-workspace') {
      const hermesUrl = flags.get('hermes-url');
      const hermesHost = flags.get('hermes-host');
      const updated = directory.updateWorkspaceHermes(required(flags, 'workspace'), {
        ...(hermesUrl ? { hermesBaseUrl: validateTargetUrl(hermesUrl).toString() } : {}),
        // An empty --hermes-host clears the override.
        ...(flags.has('hermes-host') ? { hermesHostHeader: hermesHost ? validateHostHeader(hermesHost) : null } : {}),
      });
      return JSON.stringify(
        { workspaceId: updated.id, hermesBaseUrl: updated.hermesBaseUrl, hermesHostHeader: updated.hermesHostHeader },
        null,
        2,
      );
    }
    if (command === 'invite') {
      const role = flags.get('role') ?? 'member';
      if (!isEdgeRole(role)) throw new Error('--role must be owner or member');
      const invitation = directory.createInvitation(required(flags, 'workspace'), required(flags, 'email'), role);
      return JSON.stringify(
        { email: invitation.email, role: invitation.role, token: invitation.token, expiresAt: invitation.expiresAt },
        null,
        2,
      );
    }
    throw new Error('Usage: cli.js <create-workspace|update-workspace|invite> [--flag value ...]');
  } finally {
    directory.close();
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  try {
    process.stdout.write(`${runEdgeCli(process.argv.slice(2))}\n`);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
