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
