# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue or pull request for security-sensitive findings.

Instead, report vulnerabilities in **GlassReef Platform (`glassreef/platform`)** privately via **GitHub Security Advisories** at `https://github.com/glassreef/platform/security/advisories/new`.

Please include:
- A clear description of the issue and its security impact (e.g., tenant isolation, XSS / Markdown sanitization, SSRF in `@glassreef/relay`, credential storage, or auth bypass).
- Minimal reproduction steps or a failing Vitest / Playwright test case.
- Affected version or commit SHA.

## Client & Relay Security Architecture

- **Credential Protection:** Per-server tokens (`accessToken`, `refreshToken`, `sessionToken`), custom proxy headers, and client TLS materials are encrypted at rest in IndexedDB using Web Crypto `AES-GCM` with a non-extractable 256-bit `CryptoKey`. Sensitive headers and tokens are redacted from logs and error messages.
- **Multi-Server Tenant Isolation:** All 12 IndexedDB tables are keyed by a local random UUID `serverId` (never server-supplied metadata) and protected by `TenantGuard` generation fencing so stale responses from one workspace can never write into another workspace's state.
- **Two-Phase TOFU Pinning:** Initial `/api/status` discovery is strictly anonymous (`credentials: 'omit'`, zero auth headers). Post-login `install_id` pinning detects unexpected server identity changes and blocks duplicate `install_id` collisions.
- **Untrusted Content Policy:** Assistant, Kanban card, DMZ triage, and report Markdown outputs are sanitized via `DOMPurify` and `RemoteContentPolicy` before rendering. Only `http:`, `https:`, and `mailto:` links are allowed, external links require hostname confirmation, and off-origin images are tap-to-load with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, and a 25 MiB cap.
- **Relay Hardening (`@glassreef/relay`):** Binds to `127.0.0.1` in local dev, rejects non-`http(s)` targets and cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`, `168.63.129.16`), strips browser provenance headers (`Origin`, `Referer`, `Cookie`) and hop-by-hop headers, and enforces `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff` on proxied responses.
- **Opt-In Telemetry:** Crash reporting defaults to `false` (strict opt-in). Chat content and credentials are never sent to telemetry.
