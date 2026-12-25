import { useCallback, useEffect, useState } from 'react';
import { clearAdminToken, getAdminToken } from '../lib/adminToken';

interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

interface ApiOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

// Sends a request to an admin endpoint with the admin token attached.
export async function adminRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = getAdminToken();
  if (token) {
    headers['x-admin-token'] = token;
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) {
    clearAdminToken();
    window.location.reload();
  }
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  return (await response.json()) as T;
}

// Saves a file from an admin endpoint, such as the stock CSV.
export async function adminDownload(path: string, filename: string): Promise<void> {
  const token = getAdminToken();
  const response = await fetch(path, { headers: token ? { 'x-admin-token': token } : {} });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

// Loads data for an admin page. Pass null to skip the request; call reload
// after a change to fetch it again.
export function useApi<T>(path: string | null, options: ApiOptions = {}) {
  const [state, setState] = useState<ApiState<T>>({ data: null, error: null, loading: path !== null });
  const [version, setVersion] = useState(0);
  const method = options.method ?? 'GET';
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);

  useEffect(() => {
    if (path === null) {
      setState({ data: null, error: null, loading: false });
      return;
    }
    let cancelled = false;
    setState((previous) => ({ ...previous, loading: true, error: null }));
    adminRequest<T>(path, method, body === undefined ? undefined : JSON.parse(body))
      .then((data) => {
        if (!cancelled) {
          setState({ data, error: null, loading: false });
        }
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setState({ data: null, error: err.message, loading: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path, method, body, version]);

  const reload = useCallback(() => setVersion((current) => current + 1), []);

  return { ...state, reload };
}
