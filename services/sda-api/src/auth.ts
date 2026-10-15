import { createHash, timingSafeEqual } from 'node:crypto';
import { HostConfigError } from './estate.js';

export const DECLARED_SCOPES = [
  'sda.runs.submit',
  'sda.runs.read',
  'sda.runs.events.read',
  'sda.runs.output.read',
  'sda.runs.evidence.read',
  'sda.runs.graph.read',
  'sda.capabilities.graph.read'
] as const;

export interface AuthConfig {
  token: string;
  grantedScopes: string[];
}

export interface AuthDenial {
  ok: false;
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

export interface AuthSuccess {
  ok: true;
  authenticatedClientRef: string;
}

const CLIENT_REFERENCE_DIGEST_LENGTH = 32;

/**
 * The stable, pseudonymous reference of a verified bearer token: the leading
 * hex digits of its SHA-256 digest. The token itself never appears in an
 * ingress capture, only this reference.
 */
export function clientReference(token: string): string {
  const digest = createHash('sha256').update(token, 'utf8').digest('hex');
  return `client:bearer:${digest.slice(0, CLIENT_REFERENCE_DIGEST_LENGTH)}`;
}

export function resolveAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const token = env.SDA_API_TOKEN;
  if (!token || token.length === 0) {
    throw new HostConfigError('AUTH_NOT_CONFIGURED', 'SDA_API_TOKEN is required.');
  }
  const declared = (env.SDA_API_TOKEN_SCOPES ?? '')
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope.length > 0);
  return { token, grantedScopes: declared.length > 0 ? declared : [...DECLARED_SCOPES] };
}

export function presentedToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

export function constantTimeEqual(left: string, right: string): boolean {
  const leftDigest = createHash('sha256').update(left, 'utf8').digest();
  const rightDigest = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

export function authorize(
  auth: AuthConfig,
  header: string | undefined,
  requiredScopes: string[]
): AuthSuccess | AuthDenial {
  const token = presentedToken(header);
  if (token === null || !constantTimeEqual(token, auth.token)) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'A bearer token is required.' };
  }
  const missingScopes = requiredScopes.filter((scope) => !auth.grantedScopes.includes(scope));
  if (missingScopes.length > 0) {
    return {
      ok: false,
      status: 403,
      code: 'SCOPE_REQUIRED',
      message: 'The bearer token does not grant the operation scopes.',
      details: { requiredScopes, missingScopes }
    };
  }
  return { ok: true, authenticatedClientRef: clientReference(auth.token) };
}
