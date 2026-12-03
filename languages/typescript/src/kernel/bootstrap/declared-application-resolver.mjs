import { contentBytes, createDeclaredReads } from './declared-read-port.mjs';

// Same declared read seam as the C# and Python boots. The reference stays
// opaque, and the consumer verifies its declared digest before composition.
export const PROJECTED_APPLICATION_DOCUMENT_READ_ID = 'projected-application-document';

export function createDeclaredApplicationResolver({ dataAccess, readQuery } = {}) {
  let access;
  return async (ref, digest) => {
    access ??= dataAccess ?? createDeclaredReads({ query: readQuery });
    const result = await (await access).read(PROJECTED_APPLICATION_DOCUMENT_READ_ID,
      { ref, digest }, { rowLimit: 1 });
    const record = result?.recordsets?.[0]?.[0];
    if (record === undefined) return null;
    let document;
    try {
      document = JSON.parse(contentBytes(record.content_bytes).toString('utf8'));
    } catch {
      throw new Error('PROJECTED_APPLICATION_DOCUMENT_NOT_JSON');
    }
    if (document === null || typeof document !== 'object' || Array.isArray(document))
      throw new Error('PROJECTED_APPLICATION_DOCUMENT_NOT_OBJECT');
    return document;
  };
}
