'use client';

import { useCallback, useEffect, useState } from 'react';

interface AccountStatus {
  lang: 'ja' | 'en';
  connected: boolean;
  username: string | null;
  userId: string | null;
  expiresAt: string | null;
}

interface XStatusResponse {
  clientConfigured?: boolean;
  dispatchEnabled?: boolean;
  accounts?: AccountStatus[];
  error?: string;
}

export default function XAdminPage() {
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<XStatusResponse | null>(null);
  const [message, setMessage] = useState('');

  const loadStatus = useCallback(async () => {
    const res = await fetch('/api/admin/x/status');
    const body = (await res.json()) as XStatusResponse;
    setStatus(res.ok ? body : null);
    if (!res.ok) setMessage(body.error ?? 'Failed to load status');
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('error')) setMessage(params.get('error') as string);
    if (params.get('connected')) setMessage(`Connected: ${params.get('connected')}`);
    void loadStatus();
  }, [loadStatus]);

  async function signIn() {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    setMessage(res.ok ? 'Signed in' : 'Invalid admin token');
    setToken('');
    if (res.ok) await loadStatus();
  }

  return (
    <div style={{ maxWidth: 640, lineHeight: 1.6 }}>
      <h1>X (OAuth 2.0) publisher</h1>

      <section>
        <h2>1. Sign in</h2>
        <input
          type="password"
          value={token}
          placeholder="Admin token"
          onChange={(event) => setToken(event.target.value)}
        />{' '}
        <button type="button" onClick={signIn}>
          Sign in
        </button>
      </section>

      <section>
        <h2>2. Connect X accounts</h2>
        <p>
          Sign in to the target X account in this browser before clicking Connect.
        </p>
        <p>
          <a href="/api/admin/x/auth?lang=ja">
            <button type="button">Connect Japanese (ja)</button>
          </a>{' '}
          <a href="/api/admin/x/auth?lang=en">
            <button type="button">Connect English (en)</button>
          </a>
        </p>
      </section>

      {status && (
        <section>
          <h2>Status</h2>
          <p>
            OAuth Client: {status.clientConfigured ? 'Configured' : 'Missing X_CLIENT_ID / X_CLIENT_SECRET'}
            <br />
            Auto-dispatch (X_DISPATCH_ENABLED): {status.dispatchEnabled ? 'ON' : 'OFF'}
          </p>
          <ul>
            {status.accounts?.map((acc) => (
              <li key={acc.lang}>
                <strong>{acc.lang}</strong>:{' '}
                {acc.connected ? `Connected (@${acc.username})` : 'Not connected'}
              </li>
            ))}
          </ul>
        </section>
      )}

      {message && <p>{message}</p>}
    </div>
  );
}
