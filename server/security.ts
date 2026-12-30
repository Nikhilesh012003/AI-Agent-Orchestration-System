import type { Request, Response, NextFunction } from 'express';

export interface SecretFinding {
  kind: string;
  start: number;
  end: number;
  preview: string;
}

const SECRET_PATTERNS: Array<{ kind: string; regex: RegExp }> = [
  { kind: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { kind: 'OpenAI / API Token', regex: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { kind: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b/g },
  { kind: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'Bearer Token', regex: /Bearer\s+[A-Za-z0-9\-._~+/]{24,}=*/gi },
  { kind: 'Credential Assignment', regex: /\b(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|PRIVATE_KEY|PASSWORD|DB_PASSWORD)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{12,}["']?/gi },
];

export function scanSecrets(input: string): SecretFinding[] {
  if (!input || typeof input !== 'string') return [];
  const findings: SecretFinding[] = [];
  for (const { kind, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(input)) !== null) {
      const value = match[0];
      const preview = value.length <= 10 ? '[redacted]' : `${value.slice(0, 4)}…${value.slice(-3)}`;
      findings.push({
        kind,
        start: match.index,
        end: match.index + value.length,
        preview,
      });
    }
  }
  return findings;
}

export function redactSecrets(input: string): string {
  if (!input || typeof input !== 'string') return '';
  let output = input;
  for (const { kind, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    output = output.replace(regex, `[REDACTED:${kind.toUpperCase().replace(/\s+/g, '_')}]`);
  }
  return output;
}

export function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unexpected server error';
  const redacted = redactSecrets(raw).replace(/\s+/g, ' ').trim();
  return redacted.length > 360 ? `${redacted.slice(0, 360)}…` : redacted;
}

export function isSafeLoopbackUrl(raw: string | undefined): URL | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isSafeConfiguredServiceUrl(raw: string | undefined): URL | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    // Block cloud link-local metadata endpoints
    if (
      host === '169.254.169.254' ||
      host.startsWith('169.254.') ||
      host === 'metadata.google.internal' ||
      host === 'metadata'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function validateSameOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    const directHost = String(req.headers.host || '').toLowerCase();
    if (originHost === directHost || (forwardedHost && originHost === forwardedHost)) {
      next();
      return;
    }
  } catch {
    // Reject malformed Origin header
  }
  res.status(403).json({ error: 'Cross-origin mutation requests are not permitted.' });
}

export function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = String(req.ip || req.socket.remoteAddress || 'local');
    const cutoff = now - windowMs;
    const list = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    list.push(now);
    hits.set(key, list);

    if (hits.size > 500) {
      for (const [k, values] of hits.entries()) {
        if (!values.some((ts) => ts > cutoff)) {
          hits.delete(k);
        }
      }
    }
    next();
  };
}
