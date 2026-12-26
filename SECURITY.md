# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Eidolon for Hermes (Web App)**, please report it privately via GitHub Security Advisories or email **security@eidolonlabs.ai**. Do not open a public issue or PR for security-sensitive findings.

## Security Architecture

- **Credential Protection:** Per-server tokens (`accessToken`, `refreshToken`, `sessionToken`) and custom proxy headers are encrypted at rest in IndexedDB using Web Crypto `AES-GCM` with a non-extractable 256-bit `CryptoKey`. Sensitive headers and tokens are redacted from logs and error messages.
- **Multi-Server Tenant Isolation:** All 12 IndexedDB tables are keyed by local `serverId` and protected by `TenantGuard` generation fencing so stale responses from one server can never write into another server's state.
- **Two-Phase TOFU Pinning:** Initial `/api/status` discovery is anonymous. Post-login `install_id` pinning detects unexpected server identity changes and blocks duplicate `install_id` collisions.
- **Untrusted Content Policy:** Assistant and tool outputs are sanitized before rendering. Only `http:`, `https:`, and `mailto:` links are allowed, external links require hostname confirmation, and off-origin images are tap-to-load with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, and a 25 MiB cap.
- **Optional Local Relay Hardening:** The optional Node relay binds to `127.0.0.1` by default, rejects non-`http(s)` targets and cloud metadata endpoints (`169.254.169.254`), strips browser provenance headers (`Origin`, `Referer`, `Cookie`), and enforces `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff` on proxied responses.
- **Opt-In Telemetry:** Crash reporting defaults to `false` (strict opt-in). Chat content and credentials are never sent to telemetry.
