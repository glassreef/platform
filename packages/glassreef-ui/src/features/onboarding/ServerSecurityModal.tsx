import { useStore } from '@nanostores/react';
import { FileKey2, Plus, Shield, Trash2, Upload } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@glassreef/ui/components/ui';
import { validateCustomHeaders } from '@glassreef/core/lib/protocol/address-parser';
import type { ServerTlsCredentials } from '@glassreef/core/lib/security/credential-vault';
import { $relayCapabilities } from '@glassreef/core/store';

interface HeaderRow {
  readonly id: string;
  key: string;
  value: string;
}

type ClientCertMode = 'none' | 'pfx' | 'pem';

const MAX_PFX_FILE_BYTES = 384 * 1024;
const MAX_PEM_FILE_BYTES = 256 * 1024;

export interface ServerSecurityModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialHeaders: Readonly<Record<string, string>>;
  initialTls?: ServerTlsCredentials;
  relayActive?: boolean;
  /**
   * Show local-relay mTLS (.p12 / PEM) & Custom Root CA controls.
   * Defaults to `false` on Web; pass `true` to opt in for local-relay mTLS setups.
   */
  showMtlsControls?: boolean;
  onSave: (headers: Record<string, string>, tls?: ServerTlsCredentials) => void;
}

function toRows(headers: Readonly<Record<string, string>>): HeaderRow[] {
  const entries = Object.entries(headers);
  if (entries.length === 0) {
    return [{ id: 'row-0', key: '', value: '' }];
  }
  return entries.map(([key, value], idx) => ({
    id: `row-${idx}-${key}`,
    key,
    value,
  }));
}

function deriveClientCertMode(tls: ServerTlsCredentials | undefined): ClientCertMode {
  if (tls?.pfxBase64) return 'pfx';
  if (tls?.certPem || tls?.keyPem) return 'pem';
  return 'none';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function ServerSecurityModal({
  open,
  onOpenChange,
  initialHeaders,
  initialTls,
  relayActive,
  showMtlsControls = false,
  onSave,
}: ServerSecurityModalProps) {
  const relayCaps = useStore($relayCapabilities);
  const isRelayActive = relayActive ?? relayCaps.relay;

  const [rows, setRows] = useState<HeaderRow[]>(() => toRows(initialHeaders));
  const [certMode, setCertMode] = useState<ClientCertMode>(() => deriveClientCertMode(initialTls));
  const [pfxBase64, setPfxBase64] = useState<string>(initialTls?.pfxBase64 ?? '');
  const [pfxFileName, setPfxFileName] = useState<string>(initialTls?.pfxFileName ?? '');
  const [passphrase, setPassphrase] = useState<string>(initialTls?.passphrase ?? '');
  const [certPem, setCertPem] = useState<string>(initialTls?.certPem ?? '');
  const [certFileName, setCertFileName] = useState<string>(initialTls?.certFileName ?? '');
  const [keyPem, setKeyPem] = useState<string>(initialTls?.keyPem ?? '');
  const [keyFileName, setKeyFileName] = useState<string>(initialTls?.keyFileName ?? '');
  const [caPem, setCaPem] = useState<string>(initialTls?.caPem ?? '');
  const [caFileName, setCaFileName] = useState<string>(initialTls?.caFileName ?? '');
  const [errors, setErrors] = useState<string[]>([]);

  const resetFromProps = () => {
    setRows(toRows(initialHeaders));
    setCertMode(deriveClientCertMode(initialTls));
    setPfxBase64(initialTls?.pfxBase64 ?? '');
    setPfxFileName(initialTls?.pfxFileName ?? '');
    setPassphrase(initialTls?.passphrase ?? '');
    setCertPem(initialTls?.certPem ?? '');
    setCertFileName(initialTls?.certFileName ?? '');
    setKeyPem(initialTls?.keyPem ?? '');
    setKeyFileName(initialTls?.keyFileName ?? '');
    setCaPem(initialTls?.caPem ?? '');
    setCaFileName(initialTls?.caFileName ?? '');
    setErrors([]);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      resetFromProps();
    }
    onOpenChange(nextOpen);
  };

  const handleAddRow = () => {
    setRows((prev) => [...prev, { id: `row-${Date.now()}-${prev.length}`, key: '', value: '' }]);
  };

  const handleUpdateRow = (id: string, field: 'key' | 'value', nextValue: string) => {
    setRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: nextValue } : row)),
    );
    setErrors([]);
  };

  const handleRemoveRow = (id: string) => {
    setRows((prev) => {
      const next = prev.filter((row) => row.id !== id);
      return next.length > 0 ? next : [{ id: `row-${Date.now()}`, key: '', value: '' }];
    });
    setErrors([]);
  };

  const handlePfxFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_PFX_FILE_BYTES) {
      setErrors(['Client .p12/.pfx file must be 384 KiB or smaller.']);
      return;
    }
    const buf = await file.arrayBuffer();
    setPfxBase64(arrayBufferToBase64(buf));
    setPfxFileName(file.name);
    setErrors([]);
  };

  const handlePemFileChange = async (
    e: ChangeEvent<HTMLInputElement>,
    onLoaded: (text: string, name: string) => void,
    label: string,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_PEM_FILE_BYTES) {
      setErrors([`${label} file must be 256 KiB or smaller.`]);
      return;
    }
    const text = await file.text();
    onLoaded(text.trim(), file.name);
    setErrors([]);
  };

  const handleSave = () => {
    const rawHeaders: Record<string, string> = {};
    for (const row of rows) {
      if (!row.key.trim() && !row.value.trim()) continue;
      rawHeaders[row.key] = row.value;
    }

    const result = validateCustomHeaders(rawHeaders);
    const nextErrors: string[] = [...result.errors];

    let nextTls: ServerTlsCredentials | undefined = showMtlsControls ? undefined : initialTls;
    if (showMtlsControls && isRelayActive) {
      const trimmedCert = certPem.trim();
      const trimmedKey = keyPem.trim();
      const trimmedCa = caPem.trim();

      if (certMode === 'pfx') {
        if (!pfxBase64.trim()) {
          nextErrors.push('Select a .p12 or .pfx client certificate file, or switch mTLS to None.');
        }
      } else if (certMode === 'pem') {
        if (!trimmedCert || !trimmedKey) {
          nextErrors.push('Provide both a PEM client certificate and a PEM private key.');
        } else {
          if (
            !trimmedCert.includes('-----BEGIN CERTIFICATE-----') ||
            !trimmedCert.includes('-----END CERTIFICATE-----')
          ) {
            nextErrors.push('Client certificate must be valid PEM (-----BEGIN CERTIFICATE-----).');
          }
          if (!trimmedKey.includes('-----BEGIN ') || !trimmedKey.includes('PRIVATE KEY-----')) {
            nextErrors.push('Client private key must be valid PEM (-----BEGIN ... PRIVATE KEY-----).');
          }
        }
      }

      if (
        trimmedCa &&
        (!trimmedCa.includes('-----BEGIN CERTIFICATE-----') ||
          !trimmedCa.includes('-----END CERTIFICATE-----'))
      ) {
        nextErrors.push('Custom Root CA must be valid PEM (-----BEGIN CERTIFICATE-----).');
      }

      if (nextErrors.length === 0) {
        const built: ServerTlsCredentials = {
          ...(certMode === 'pfx' && pfxBase64.trim()
            ? {
                pfxBase64: pfxBase64.trim(),
                ...(pfxFileName ? { pfxFileName } : {}),
                ...(passphrase ? { passphrase } : {}),
              }
            : {}),
          ...(certMode === 'pem' && trimmedCert && trimmedKey
            ? {
                certPem: trimmedCert,
                ...(certFileName ? { certFileName } : {}),
                keyPem: trimmedKey,
                ...(keyFileName ? { keyFileName } : {}),
                ...(passphrase ? { passphrase } : {}),
              }
            : {}),
          ...(trimmedCa
            ? {
                caPem: trimmedCa,
                ...(caFileName ? { caFileName } : {}),
              }
            : {}),
        };
        if (built.pfxBase64 || built.certPem || built.caPem) {
          nextTls = built;
        }
      }
    }

    if (nextErrors.length > 0) {
      setErrors(nextErrors);
      return;
    }

    onSave(result.sanitized, nextTls);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-[var(--brand-violet-500)]" aria-hidden="true" />
            {showMtlsControls ? 'TLS, mTLS & Proxy Headers' : 'Proxy Headers'}
          </DialogTitle>
          <DialogDescription>
            {showMtlsControls
              ? 'Configure optional reverse-proxy headers (such as Cloudflare Access service tokens), mutual TLS client certificates, and custom Root CAs.'
              : 'Configure optional reverse-proxy headers (such as Cloudflare Access service tokens).'}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[70vh] space-y-5 overflow-y-auto pr-1">
          {/* Custom Proxy Headers */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                Custom Proxy Headers
              </h3>
              <Button variant="secondary" size="sm" onClick={handleAddRow}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Header
              </Button>
            </div>

            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div key={row.id} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    value={row.key}
                    onChange={(e) => handleUpdateRow(row.id, 'key', e.target.value)}
                    placeholder={idx === 0 ? 'CF-Access-Client-Id' : 'Header name'}
                    aria-label={`Header name ${idx + 1}`}
                    className="min-h-11 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={row.value}
                    onChange={(e) => handleUpdateRow(row.id, 'value', e.target.value)}
                    placeholder={idx === 0 ? 'Header value' : 'Value'}
                    aria-label={`Header value ${idx + 1}`}
                    className="min-h-11 flex-1 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-card)] px-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleRemoveRow(row.id)}
                    aria-label={`Remove header ${idx + 1}`}
                  >
                    <Trash2 className="h-4 w-4 text-[var(--muse-text-secondary)]" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>

            <p className="text-xs text-[var(--muse-text-muted)]">
              Reserved headers (Authorization, Cookie, Host, X-Hermes-Session-Token, Sec-WebSocket-*)
              are blocked automatically.
            </p>
          </section>

          {/* mTLS & Custom Root CA (opt-in on Web; native mTLS remains primary on iOS/Android) */}
          {showMtlsControls ? (
            isRelayActive ? (
            <section className="space-y-4 rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4">
              <div className="space-y-1">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--muse-text-primary)]">
                  <FileKey2 className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                  Local Relay mTLS &amp; Custom Root CA
                </h3>
                <p className="text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                  Encrypted at rest in your local <code className="font-mono">CredentialVault</code>{' '}
                  and bound to an isolated per-server <code className="font-mono">https.Agent</code>{' '}
                  in <code className="font-mono">@glassreef/relay</code> for both REST and WebSocket traffic.
                </p>
              </div>

              {/* Client Cert Mode Selector */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
                  Client Certificate (mTLS)
                </span>
                <div className="grid grid-cols-3 gap-1.5 rounded-[var(--muse-radius-md)] bg-[var(--muse-bg)] p-1">
                  {(
                    [
                      { id: 'none', label: 'None' },
                      { id: 'pfx', label: '.p12 / .pfx' },
                      { id: 'pem', label: 'PEM Cert + Key' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setCertMode(opt.id);
                        setErrors([]);
                      }}
                      className={`min-h-11 rounded-[var(--muse-radius-sm)] px-2 text-xs font-medium transition-colors cursor-pointer ${
                        certMode === opt.id
                          ? 'bg-[var(--brand-violet-600)] text-white shadow-sm'
                          : 'text-[var(--muse-text-secondary)] hover:text-[var(--muse-text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {certMode === 'pfx' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-surface)] px-3.5 text-xs font-medium text-[var(--muse-text-primary)] hover:border-[var(--brand-violet-500)]/50">
                      <Upload className="h-4 w-4 text-[var(--brand-violet-500)]" aria-hidden="true" />
                      {pfxFileName ? `Loaded: ${pfxFileName}` : 'Import .p12 / .pfx'}
                      <input
                        type="file"
                        accept=".p12,.pfx,application/x-pkcs12"
                        onChange={(e) => void handlePfxFileChange(e)}
                        className="sr-only"
                      />
                    </label>
                    {pfxBase64 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setPfxBase64('');
                          setPfxFileName('');
                        }}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="PKCS#12 Passphrase (optional)"
                    aria-label="PKCS#12 passphrase"
                    className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                </div>
              )}

              {certMode === 'pem' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--muse-text-secondary)]">
                        Client Certificate PEM {certFileName ? `(${certFileName})` : ''}
                      </span>
                      <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-2.5 text-xs font-medium text-[var(--brand-violet-200)] hover:underline">
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        Load .pem/.crt
                        <input
                          type="file"
                          accept=".pem,.crt,.cer"
                          onChange={(e) =>
                            void handlePemFileChange(
                              e,
                              (text, name) => {
                                setCertPem(text);
                                setCertFileName(name);
                              },
                              'Client certificate',
                            )
                          }
                          className="sr-only"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={3}
                      value={certPem}
                      onChange={(e) => setCertPem(e.target.value)}
                      placeholder="-----BEGIN CERTIFICATE-----"
                      aria-label="Client certificate PEM"
                      className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--muse-text-secondary)]">
                        Client Private Key PEM {keyFileName ? `(${keyFileName})` : ''}
                      </span>
                      <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-2.5 text-xs font-medium text-[var(--brand-violet-200)] hover:underline">
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        Load .key/.pem
                        <input
                          type="file"
                          accept=".key,.pem"
                          onChange={(e) =>
                            void handlePemFileChange(
                              e,
                              (text, name) => {
                                setKeyPem(text);
                                setKeyFileName(name);
                              },
                              'Client private key',
                            )
                          }
                          className="sr-only"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={3}
                      value={keyPem}
                      onChange={(e) => setKeyPem(e.target.value)}
                      placeholder="-----BEGIN PRIVATE KEY-----"
                      aria-label="Client private key PEM"
                      className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                    />
                  </div>

                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Private Key Passphrase (optional)"
                    aria-label="Private key passphrase"
                    className="min-h-11 w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] px-3 text-sm text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                  />
                </div>
              )}

              {/* Custom Root CA */}
              <div className="space-y-1.5 border-t border-[var(--muse-border)] pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muse-text-secondary)]">
                    Custom Root CA (.pem / .crt) {caFileName ? `· ${caFileName}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[var(--muse-radius-sm)] px-2.5 text-xs font-medium text-[var(--brand-violet-200)] hover:underline">
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      Import CA
                      <input
                        type="file"
                        accept=".pem,.crt,.cer"
                        onChange={(e) =>
                          void handlePemFileChange(
                            e,
                            (text, name) => {
                              setCaPem(text);
                              setCaFileName(name);
                            },
                            'Custom Root CA',
                          )
                        }
                        className="sr-only"
                      />
                    </label>
                    {caPem && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCaPem('');
                          setCaFileName('');
                        }}
                      >
                        Clear
                      </Button>
                    )}
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={caPem}
                  onChange={(e) => setCaPem(e.target.value)}
                  placeholder="Optional private Root CA PEM (-----BEGIN CERTIFICATE-----)"
                  aria-label="Custom Root CA PEM"
                  className="w-full rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-2.5 font-mono text-xs text-[var(--muse-text-primary)] placeholder:text-[var(--muse-text-muted)] focus:border-[var(--brand-violet-500)] focus:outline-none"
                />
              </div>
            </section>
          ) : (
            <>
              {/* Static Cloud PWA Mode: Browser OS-Managed mTLS Note */}
              <section className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 space-y-2">
                <h3 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                  Static Cloud PWA Mode — Browser OS-Managed Certificates
                </h3>
                <p className="text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                  Local Node relay is not active in static cloud PWA mode, so browser-managed OS
                  certificates are used instead of per-target <code className="font-mono">.p12</code>{' '}
                  or Root CA uploads. Install your client certificate or Root CA in your OS trust
                  store (macOS Keychain Access, Windows Certificate Manager, Linux NSS, or
                  iOS/Android Profile) — or run with <code className="font-mono">@glassreef/relay</code>{' '}
                  locally to configure per-server mTLS directly here.
                </p>
              </section>

              {/* Reverse Proxy CORS & WebSocket Origin */}
              <section className="rounded-[var(--muse-radius-lg)] border border-[var(--muse-border)] bg-[var(--muse-card)] p-4 space-y-2">
                <h3 className="text-sm font-semibold text-[var(--muse-text-primary)]">
                  Direct Static PWA &amp; Reverse-Proxy Setup
                </h3>
                <p className="text-xs leading-relaxed text-[var(--muse-text-secondary)]">
                  When connecting from a hosted static PWA without the local Node relay, configure
                  your reverse proxy (Caddy/Nginx) to allow this app&apos;s origin and forward
                  WebSocket upgrades cleanly:
                </p>
                <pre className="overflow-x-auto rounded-[var(--muse-radius-md)] border border-[var(--muse-border)] bg-[var(--muse-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--muse-text-secondary)]">
{`header Access-Control-Allow-Origin "https://app.hermes.eidolonlabs.ai"
header Access-Control-Allow-Headers "Authorization, Content-Type, X-Hermes-Session-Token"
reverse_proxy 127.0.0.1:9120 {
  header_up Origin http://127.0.0.1:9120
}`}
                </pre>
              </section>
            </>
          )
          ) : null}

          {errors.length > 0 && (
            <div
              role="alert"
              className="rounded-[var(--muse-radius-md)] border border-[var(--status-red-500)]/40 bg-[var(--status-red-500)]/10 p-3 text-xs text-[var(--status-red-500)]"
            >
              {errors.map((err) => (
                <p key={err}>{err}</p>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Save Security Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
