export interface EndpointDirectoryEntry {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  description: string;
  auth: 'public' | 'customer' | 'owner';
}

export interface ServerEndpointStatus {
  ok: boolean;
  status: 'online' | 'offline';
  serviceName: string;
  origin: string;
  apiBaseUrl: string;
  healthUrl: string;
  port: number;
  nodeEnv: string;
  uptimeSeconds: number;
  timestamp: string;
  endpoints: EndpointDirectoryEntry[];
  allowedOrigins?: string[];
  configFlags?: {
    hasAppUrl: boolean;
    hasGeminiKey: boolean;
    emailDeliveryConfigured: boolean;
  };
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 25_000;

function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed === '/' ? '' : trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, ''));
    }
  } catch {
    /* ignore invalid override */
  }
  return '';
}

export function getConfiguredApiBaseUrl(): string {
  const viteOverride = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_API_URL;
  return normalizeBaseUrl(viteOverride);
}

export function getResolvedWebsiteOrigin(): string {
  const configured = getConfiguredApiBaseUrl();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

export function buildApiUrl(apiPath: string): string {
  if (/^https?:\/\//i.test(apiPath)) {
    return apiPath;
  }
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const base = getConfiguredApiBaseUrl();
  if (!base) return normalizedPath;
  if (base.endsWith('/api') && normalizedPath.startsWith('/api/')) {
    return `${base}${normalizedPath.slice(4)}`;
  }
  return `${base}${normalizedPath}`;
}

export async function apiRequestJson<T>(
  apiPath: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<{ ok: boolean; status: number; data: T }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const url = buildApiUrl(apiPath);

  try {
    const headers = new Headers(init.headers);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    const res = await fetch(url, {
      ...init,
      credentials: init.credentials ?? 'same-origin',
      headers,
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();
    if (res.status === 204 && !rawText) {
      return { ok: true, status: 204, data: {} as T };
    }

    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!parsed || typeof parsed !== 'object') {
      const looksLikeHtml =
        contentType.includes('text/html') || /^\s*<!doctype\s+html|^\s*<html/i.test(rawText);
      if (looksLikeHtml) {
        throw new Error(
          `Endpoint ${apiPath} returned HTML instead of JSON (HTTP ${res.status}${
            res.redirected ? ', redirected by host proxy' : ''
          }). Refresh the page or re-deploy the app so the updated server API routes are live.`
        );
      }
      throw new Error(
        res.ok
          ? `Endpoint ${apiPath} returned an unexpected non-JSON response (HTTP ${res.status}${
              contentType ? `, ${contentType}` : ''
            }).`
          : `Server endpoint returned HTTP ${res.status} on ${apiPath}. Please refresh and try again.`
      );
    }

    return { ok: res.ok, status: res.status, data: parsed as T };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request to the banking server endpoint timed out. Please try again.');
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error('Unable to reach the banking server endpoint.');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function pingServerHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  timestamp?: string;
}> {
  const started = performance.now();
  const { ok, data } = await apiRequestJson<{ ok?: boolean; timestamp?: string }>(
    '/api/health',
    { method: 'GET' },
    10_000
  );
  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  if (!ok || !data.ok) {
    throw new Error('Server health check did not return ok.');
  }
  return { ok: true, latencyMs, timestamp: data.timestamp };
}

export async function fetchServerEndpointInfo(): Promise<ServerEndpointStatus> {
  const { ok, data } = await apiRequestJson<ServerEndpointStatus>('/api/endpoint', {
    method: 'GET',
  });
  if (!ok) {
    throw new Error(data.error || 'Unable to inspect server endpoint.');
  }
  return data;
}

export async function fetchOwnerEndpointDiagnostics(
  ownerToken: string
): Promise<ServerEndpointStatus> {
  const { ok, data } = await apiRequestJson<ServerEndpointStatus>('/api/owner/endpoint', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${ownerToken}`,
    },
  });
  if (!ok) {
    throw new Error(data.error || 'Unable to load server endpoint diagnostics.');
  }
  return data;
}
