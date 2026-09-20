import fs from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';

// The data-access authority the boot's single fixed ground read returns is
// declared data; this module is the boot's structural admission of it. The
// schema is single-sourced under kernel/schemas/ and projected byte-for-byte
// into this home by tools/scripts/project-kernel-bootstrap-authority-schemas.mjs.
// The projection annotation is repository provenance, not contract vocabulary,
// so it is removed before the schema is compiled. A missing or uncompilable
// schema fails closed: the boot never proceeds on an unadmitted authority.
export const DATA_ACCESS_AUTHORITY_SCHEMA_FILE = 'sda-kernel-boot-data-access-authority.v1.schema.json';
const SCHEMA_PATH = new URL('./' + DATA_ACCESS_AUTHORITY_SCHEMA_FILE, import.meta.url);
let validator;

function compile() {
  if (validator !== undefined) return validator;
  let projected;
  try {
    projected = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  } catch {
    throw new Error('DATA_ACCESS_AUTHORITY_SCHEMA_UNAVAILABLE:' + DATA_ACCESS_AUTHORITY_SCHEMA_FILE);
  }
  delete projected['x-projected-from'];
  try {
    validator = new Ajv2020({ strict: true, allErrors: true }).compile(projected);
  } catch (error) {
    throw new Error('DATA_ACCESS_AUTHORITY_SCHEMA_UNAVAILABLE:' + DATA_ACCESS_AUTHORITY_SCHEMA_FILE + ':' + error.message);
  }
  return validator;
}

// The load path calls this after the ground read and before any consumer sees
// the authority. A malformed authority is refused with the declaring identity
// and the first schema failures, never silently admitted.
export function assertDataAccessAuthoritySchema(authority) {
  const validate = compile();
  if (validate(authority)) return authority;
  const authorityId = typeof authority?.authorityId === 'string' ? authority.authorityId : 'unknown';
  const detail = (validate.errors ?? [])
    .slice(0, 4)
    .map(error => `${error.instancePath || '/'} ${error.message}`)
    .join('; ');
  throw new Error('DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:' + authorityId + ':' + detail);
}
