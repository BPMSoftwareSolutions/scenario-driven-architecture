export const OBSERVATION_PREFIX = 'SFX_OBSERVATION ';
export const TIMING_PREFIX = 'SFX_TIMING ';

export interface ParsedObservation {
  kind: string;
  payload: unknown;
}

export function parseObservationLine(line: string): ParsedObservation | null {
  if (!line.startsWith(OBSERVATION_PREFIX)) return null;
  const text = line.slice(OBSERVATION_PREFIX.length).trim();
  if (text.length === 0) return { kind: 'observation.malformed', payload: { line } };
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { kind: 'observation.malformed', payload: { line: text } };
  }
  const kind =
    payload !== null && typeof payload === 'object' && typeof (payload as { observationType?: unknown }).observationType === 'string'
      ? (payload as { observationType: string }).observationType
      : 'observation';
  return { kind, payload };
}

const FAILURE_MESSAGE_BOUND = 1024;

/**
 * The CLI's declared `--json` error record, `{"error":{"code","message"}}` on stderr. Returns the
 * run failure it declares, or null for any other line (a native diagnostic, not an event).
 */
export function parseCliErrorRecord(line: string): { code: string; message: string } | null {
  const text = line.trim();
  if (!text.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const error = parsed !== null && typeof parsed === 'object' ? (parsed as { error?: unknown }).error : undefined;
  if (error === null || typeof error !== 'object') return null;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (typeof code !== 'string' || code.length === 0 || typeof message !== 'string') return null;
  return { code, message: message.length > FAILURE_MESSAGE_BOUND ? `${message.slice(0, FAILURE_MESSAGE_BOUND - 1)}…` : message };
}

export class LineSplitter {
  private carry = '';

  push(chunk: string): string[] {
    const text = this.carry + chunk;
    const lines = text.split(/\r?\n/);
    this.carry = lines.pop() ?? '';
    return lines;
  }

  flush(): string[] {
    if (this.carry.length === 0) return [];
    const line = this.carry;
    this.carry = '';
    return [line];
  }
}
