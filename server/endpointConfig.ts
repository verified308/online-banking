import type { NextFunction, Request, Response } from 'express';

export interface EndpointDirectoryItem {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  description: string;
  auth: 'public' | 'customer' | 'owner';
}

export interface ServerEndpointInfo {
  ok: true;
  status: 'online';
  serviceName: string;
  origin: string;
  apiBaseUrl: string;
  healthUrl: string;
  port: number;
  nodeEnv: string;
  uptimeSeconds: number;
  timestamp: string;
  endpoints: EndpointDirectoryItem[];
}

const DEFAULT_LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://0.0.0.0:3000',
];

function parseOrigin(raw: string | undefined): string | null {
  const val = (raw || '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveRequestOrigin(req: Request): string {
  const forwardedHostRaw = req.headers['x-forwarded-host'];
  const hostRaw = Array.isArray(forwardedHostRaw)
    ? forwardedHostRaw[0]
    : forwardedHostRaw || req.headers.host || '';
  const host = String(hostRaw).split(',')[0].trim();

  const forwardedProtoRaw = req.headers['x-forwarded-proto'];
  const protoRaw = Array.isArray(forwardedProtoRaw)
    ? forwardedProtoRaw[0]
    : forwardedProtoRaw || req.protocol || 'http';
  const proto = String(protoRaw).split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';

  if (host) {
    const candidate = parseOrigin(`${proto}://${host}`);
    if (candidate) return candidate;
  }

  return (
    parseOrigin(process.env.APP_URL) ||
    parseOrigin(process.env.PUBLIC_URL) ||
    `http://localhost:${Number(process.env.PORT) || 3000}`
  );
}

export function getAllowedOrigins(req?: Request): string[] {
  const allowed = new Set<string>(DEFAULT_LOCAL_ORIGINS);

  const envOrigins = [
    process.env.APP_URL,
    process.env.PUBLIC_URL,
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ];

  for (const item of envOrigins) {
    const origin = parseOrigin(item);
    if (origin) allowed.add(origin);
  }

  if (req) {
    const reqOrigin = resolveRequestOrigin(req);
    if (reqOrigin) allowed.add(reqOrigin);
  }

  return Array.from(allowed);
}

function isAllowedWebsiteOrigin(originHeader: string, req: Request): boolean {
  const parsed = parseOrigin(originHeader);
  if (!parsed) return false;

  const allowed = getAllowedOrigins(req);
  if (allowed.includes(parsed)) return true;

  // Match paired Cloud Run preview/shared origins when their service slug shares the same app hash
  try {
    const incomingUrl = new URL(parsed);
    const reqUrl = new URL(resolveRequestOrigin(req));
    if (
      incomingUrl.protocol === 'https:' &&
      reqUrl.protocol === 'https:' &&
      incomingUrl.hostname.endsWith('.run.app') &&
      reqUrl.hostname.endsWith('.run.app')
    ) {
      const stripMode = (host: string) => host.replace(/^ais-(dev|pre)-/, '');
      if (stripMode(incomingUrl.hostname) === stripMode(reqUrl.hostname)) {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

export function applyEndpointCors(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && isAllowedWebsiteOrigin(originHeader, req)) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

export const CORE_ENDPOINT_DIRECTORY: EndpointDirectoryItem[] = [
  { method: 'GET', path: '/api/health', description: 'Server health probe', auth: 'public' },
  { method: 'GET', path: '/api/endpoint', description: 'Resolved server endpoint metadata', auth: 'public' },
  { method: 'GET', path: '/api/public/config', description: 'Public banking settings & status', auth: 'public' },
  { method: 'GET', path: '/api/auth/email-status', description: 'Email verification service readiness', auth: 'public' },
  { method: 'POST', path: '/api/auth/send-verification', description: 'Send 6-digit email verification code', auth: 'public' },
  { method: 'POST', path: '/api/auth/verify-email', description: 'Verify 6-digit email code', auth: 'public' },
  { method: 'POST', path: '/api/auth/register', description: 'Customer account registration', auth: 'public' },
  { method: 'POST', path: '/api/auth/login', description: 'Customer login', auth: 'public' },
  { method: 'GET', path: '/api/me', description: 'Active customer account & balance sync', auth: 'customer' },
  { method: 'POST', path: '/api/kyc/send-code', description: 'Send 6-digit KYC verification email code', auth: 'customer' },
  { method: 'POST', path: '/api/kyc/verify-code', description: 'Verify 6-digit KYC email code', auth: 'customer' },
  { method: 'POST', path: '/api/kyc/verify', description: 'AI KYC identity verification', auth: 'customer' },
  { method: 'POST', path: '/api/transfers/send', description: 'External customer transfer', auth: 'customer' },
  { method: 'POST', path: '/api/cards/debit/register', description: 'Debit card enrollment', auth: 'customer' },
  { method: 'POST', path: '/api/cards/credit/register', description: 'Credit card enrollment', auth: 'customer' },
  { method: 'GET', path: '/api/crypto/rates', description: 'Live simulated crypto market rates', auth: 'public' },
  { method: 'GET', path: '/api/us-banks/directory', description: 'U.S. minor & regional bank directory', auth: 'public' },
  { method: 'POST', path: '/api/owner/kyc/send-code', description: 'Owner sends KYC verification code to client email', auth: 'owner' },
  { method: 'GET', path: '/api/owner/endpoint', description: 'Owner server endpoint diagnostics', auth: 'owner' },
  { method: 'GET', path: '/api/owner/email/status', description: 'Owner email service diagnostics', auth: 'owner' },
];

export function getPublicEndpointInfo(req: Request, port: number): ServerEndpointInfo {
  const origin = resolveRequestOrigin(req);
  return {
    ok: true,
    status: 'online',
    serviceName: 'Chase Online Premium Banking API',
    origin,
    apiBaseUrl: `${origin}/api`,
    healthUrl: `${origin}/api/health`,
    port,
    nodeEnv: process.env.NODE_ENV || 'development',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    endpoints: CORE_ENDPOINT_DIRECTORY,
  };
}
