import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The capability parity ledger derives, from the platform capability catalog
// and the six mechanic registries, which obligation targets carry each declared
// capability. The law is semantic portability: csharp, node and python must
// each realize the same capability through an admitted supplier. A one-target
// supplier is a gap, a declared supplier variant of a cross-language class, a
// target-bound host detail, or a superseded identity - never a capability class
// of its own.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const authorityRef = 'kernel/semantic-authority/consumer/capability-parity.authority.v1.json';
const catalogRef = 'kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json';
const mandatoryRef = 'kernel/semantic-authority/consumer/sda-platform-mechanic-parity.semantic-authority.json';
const ledgerRef = 'docs/capability-parity-ledger.md';
const registryRef = target => `kernel/semantic-authority/consumer/${target}-mechanic-registry.authority.v1.json`;
const hostAuthorityRef = target => `kernel/semantic-authority/consumer/${target}-reference-host-provider-authority.v1.json`;
const registrySections = [
  ['contractAdmissions', 'contract-validator'],
  ['eventPorts', 'event-port'],
  ['stateProjections', 'state-projection']
];

const read = relative => JSON.parse(fs.readFileSync(path.join(repositoryRoot, relative), 'utf8'));
const exists = relative => fs.existsSync(path.join(repositoryRoot, relative));
const sorted = values => [...values].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
const list = values => values.length === 0 ? '-' : values.join('+');

// A target realizes a capability through its built-in registry or through the
// reference host's default provider authority, which holds the host-owned
// provider entries (ADR-0018) beside it.
function registryEvidence(target) {
  const documents = [read(registryRef(target))];
  if (exists(hostAuthorityRef(target))) documents.push(read(hostAuthorityRef(target)));
  const entries = new Map();
  for (const document of documents) {
    for (const [section, kind] of registrySections) {
      for (const entry of document[section] ?? []) {
        const capabilityId = entry.platformCapabilityId;
        if (typeof capabilityId !== 'string' || capabilityId.length === 0) continue;
        const record = entries.get(capabilityId) ?? { kind, sections: [] };
        record.sections.push(section);
        entries.set(capabilityId, record);
      }
    }
  }
  return entries;
}

function evidenceModel(authority) {
  const catalog = read(catalogRef);
  const catalogById = new Map();
  for (const entry of catalog.capabilities) {
    const record = catalogById.get(entry.capabilityId) ?? { kind: entry.kind, entries: [] };
    record.entries.push(entry);
    catalogById.set(entry.capabilityId, record);
  }
  const registryById = new Map();
  for (const target of [...authority.obligationTargets, ...authority.outsideObligationTargets]) {
    for (const [capabilityId, entry] of registryEvidence(target)) {
      const record = registryById.get(capabilityId) ?? { kind: entry.kind, targets: new Set(), entries: [] };
      record.targets.add(target);
      record.entries.push({ target, ...entry });
      registryById.set(capabilityId, record);
    }
  }
  return { catalog, catalogById, registryById };
}

function targetSet(record) {
  const targets = new Set();
  for (const entry of record?.entries ?? []) targets.add(entry.projectionTarget);
  return targets;
}

function classIndex(authority) {
  const byMember = new Map();
  const duplicates = [];
  for (const candidate of authority.classes ?? []) {
    for (const member of candidate.members ?? []) {
      if (byMember.has(member)) duplicates.push({ classId: candidate.classId, member, first: byMember.get(member) });
      else byMember.set(member, candidate.classId);
    }
  }
  return { byMember, duplicates };
}

export function buildLedger() {
  const authority = read(authorityRef);
  const mandatory = read(mandatoryRef);
  const { catalog, catalogById, registryById } = evidenceModel(authority);
  const { byMember, duplicates } = classIndex(authority);
  const obligation = authority.obligationTargets;
  const failures = [];
  const debt = [];
  const outsideNotes = [];
  const rows = [];
  const fail = (code, subject, detail) => failures.push({ code, subject, detail });

  for (const duplicate of duplicates) {
    fail('DUPLICATE_CLASS_MEMBER', duplicate.member, `declared in ${duplicate.first} and ${duplicate.classId}`);
  }

  const allIds = new Set([...catalogById.keys(), ...registryById.keys()]);
  for (const capabilityId of allIds) {
    const catalogRecord = catalogById.get(capabilityId);
    const registryRecord = registryById.get(capabilityId);
    const catalogTargets = targetSet(catalogRecord);
    const registryTargets = new Set(registryRecord?.targets ?? []);
    const evidenceTargets = new Set([...catalogTargets, ...registryTargets]);
    const missingObligation = obligation.filter(target => !evidenceTargets.has(target));
    const classId = byMember.get(capabilityId) ?? null;
    let status;
    let note = '';
    if (Object.hasOwn(authority.internalResolverPorts ?? {}, capabilityId)) {
      status = 'INTERNAL';
      note = authority.internalResolverPorts[capabilityId];
    } else if (Object.hasOwn(authority.superseded ?? {}, capabilityId)) {
      status = 'SUPERSEDED';
      note = authority.superseded[capabilityId];
    } else if (Object.hasOwn(authority.targetBound ?? {}, capabilityId)) {
      status = 'TARGET_BOUND';
      note = authority.targetBound[capabilityId];
    } else if (Object.hasOwn(authority.resolverDetails ?? {}, capabilityId)) {
      status = 'RESOLVER_DETAIL';
      note = authority.resolverDetails[capabilityId];
    } else if (classId !== null) {
      status = 'CLASS_MEMBER';
      note = classId;
    } else if (Object.hasOwn(authority.parityOwed ?? {}, capabilityId)) {
      status = 'PARITY_OWED';
      note = authority.parityOwed[capabilityId];
    } else if (missingObligation.length === 0) {
      status = 'PARITY';
    } else if ((authority.supplierPrefixes ?? []).some(prefix => capabilityId.startsWith(prefix))) {
      status = 'UNMAPPED_SUPPLIER';
      fail('UNMAPPED_SUPPLIER', capabilityId, `missing ${missingObligation.join('+')} and no class or disposition`);
    } else {
      status = 'PARITY_GAP';
      fail('PARITY_GAP', capabilityId, `missing ${missingObligation.join('+')} and no disposition`);
    }
    rows.push({
      capabilityId,
      kind: catalogRecord?.kind ?? registryRecord?.kind ?? 'unknown',
      catalogTargets: sorted(catalogTargets),
      registryTargets: sorted(registryTargets),
      evidenceTargets: sorted(evidenceTargets),
      missingObligation,
      status,
      classId,
      note
    });
  }

  for (const [capabilityId, reason] of Object.entries(authority.parityOwed ?? {})) {
    if (!allIds.has(capabilityId)) {
      fail('UNKNOWN_GAP_DISPOSITION', capabilityId, 'capability is not declared in the catalog or a registry');
      continue;
    }
    const row = rows.find(candidate => candidate.capabilityId === capabilityId);
    if (row && row.missingObligation.length === 0) {
      fail('STALE_GAP_DISPOSITION', capabilityId, 'parity no longer has a gap; remove the disposition');
    }
  }
  for (const [capabilityId, reason] of Object.entries(authority.targetBound ?? {})) {
    if (!allIds.has(capabilityId)) fail('UNKNOWN_DISPOSITION', capabilityId, 'target-bound capability is not declared');
    const row = rows.find(candidate => candidate.capabilityId === capabilityId);
    if (row && row.missingObligation.length === 0) fail('STALE_DISPOSITION', capabilityId, 'target-bound capability now has all obligation targets');
  }
  for (const [capabilityId, reason] of Object.entries(authority.resolverDetails ?? {})) {
    if (!allIds.has(capabilityId)) fail('UNKNOWN_DISPOSITION', capabilityId, 'resolver detail is not declared');
    const row = rows.find(candidate => candidate.capabilityId === capabilityId);
    if (row && row.missingObligation.length === 0) fail('STALE_DISPOSITION', capabilityId, 'resolver detail now has all obligation targets');
  }
  for (const [capabilityId, reason] of Object.entries(authority.internalResolverPorts ?? {})) {
    if (!allIds.has(capabilityId)) fail('UNKNOWN_DISPOSITION', capabilityId, 'internal resolver port is not declared');
  }
  for (const [capabilityId, reason] of Object.entries(authority.superseded ?? {})) {
    if (!allIds.has(capabilityId)) fail('UNKNOWN_DISPOSITION', capabilityId, 'superseded capability is not declared');
  }

  const classes = [];
  for (const candidate of authority.classes ?? []) {
    const targets = new Set();
    for (const member of candidate.members ?? []) {
      const row = rows.find(entry => entry.capabilityId === member);
      if (!row) {
        fail('UNKNOWN_CLASS_MEMBER', candidate.classId, member);
        continue;
      }
      for (const target of row.evidenceTargets) targets.add(target);
    }
    const missingObligation = obligation.filter(target => !targets.has(target));
    if (missingObligation.length > 0) {
      fail('CLASS_GAP', candidate.classId, `missing ${missingObligation.join('+')}`);
    }
    classes.push({
      classId: candidate.classId,
      meaning: candidate.meaning,
      members: candidate.members ?? [],
      targets: sorted(targets),
      missingObligation
    });
  }

  const mechanicsByTarget = new Map(obligation.map(target => [target, new Set()]));
  for (const entry of catalog.capabilities) {
    const mechanics = mechanicsByTarget.get(entry.projectionTarget);
    if (!mechanics) continue;
    for (const mechanic of entry.providesMechanics ?? []) mechanics.add(mechanic);
  }
  const mandatoryMechanics = [];
  for (const target of obligation) {
    const present = mechanicsByTarget.get(target) ?? new Set();
    const missing = (mandatory.requiredMechanics ?? []).filter(mechanic => !present.has(mechanic));
    if (missing.length > 0) fail('MANDATORY_MECHANIC_MISSING', target, missing.join(','));
    mandatoryMechanics.push({ target, missing });
  }

  for (const target of obligation) {
    for (const [capabilityId, record] of registryById) {
      if (!record.targets.has(target)) continue;
      if (Object.hasOwn(authority.internalResolverPorts ?? {}, capabilityId)) continue;
      if (Object.hasOwn(authority.superseded ?? {}, capabilityId)) continue;
      const catalogTargets = targetSet(catalogById.get(capabilityId));
      if (!catalogTargets.has(target)) fail('CATALOG_ENTRY_MISSING', capabilityId, `registry has ${target}; catalog does not`);
    }
  }

  for (const entry of catalog.capabilities) {
    if (!exists(entry.implementationRef)) {
      fail('IMPLEMENTATION_REF_MISSING', entry.capabilityId, `${entry.projectionTarget} ${entry.implementationRef}`);
    }
    if (!exists(entry.conformanceRef)) {
      debt.push({ code: 'CONFORMANCE_REF_MISSING', capabilityId: entry.capabilityId, target: entry.projectionTarget, ref: entry.conformanceRef });
    }
  }
  for (const target of authority.outsideObligationTargets) {
    for (const [capabilityId, record] of registryById) {
      if (!record.targets.has(target)) continue;
      const catalogTargets = targetSet(catalogById.get(capabilityId));
      if (!catalogTargets.has(target)) {
        outsideNotes.push({ capabilityId, target, ref: registryRef(target) });
      }
    }
  }

  const summary = rows.reduce((counts, row) => {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    return counts;
  }, {});
  const rendered = renderLedger({ authority, rows, classes, mandatoryMechanics, failures, debt, outsideNotes, summary });
  return { authority, catalog, rows, classes, mandatoryMechanics, failures, debt, outsideNotes, summary, rendered };
}

function renderLedger({ authority, rows, classes, mandatoryMechanics, failures, debt, outsideNotes, summary }) {
  const lines = [];
  lines.push('# Capability Parity Ledger');
  lines.push('');
  lines.push('Generated by `tools/scripts/capability-parity-ledger.mjs`. Do not edit by hand.');
  lines.push('');
  lines.push(`Obligation targets: \`${authority.obligationTargets.join('`, `')}\`.`);
  lines.push(`Recorded outside the obligation: \`${authority.outsideObligationTargets.join('`, `')}\`.`);
  lines.push('');
  lines.push('A capability is not a supplier identity. `PARITY` means every obligation target declares a supplier. `CLASS_MEMBER` means the capability is covered by a semantic class in `capability-parity.authority.v1.json`. `PARITY_OWED` entries are explicit gaps with an owner and exit criteria; they are not an approved target-specific category.');
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Status | Count |');
  lines.push('| --- | ---: |');
  for (const status of sorted(Object.keys(summary))) lines.push(`| ${status} | ${summary[status]} |`);
  lines.push(`| failures | ${failures.length} |`);
  lines.push(`| evidence debt | ${debt.length} |`);
  lines.push(`| recorded outside the obligation | ${outsideNotes.length} |`);
  lines.push('');
  lines.push('## Mandatory mechanics');
  lines.push('');
  lines.push('The 13-mechanic profile in `sda-platform-mechanic-parity.semantic-authority.json`, covered per obligation target by the catalog.');
  lines.push('');
  lines.push('| Target | Missing mandatory mechanics |');
  lines.push('| --- | --- |');
  for (const entry of mandatoryMechanics) lines.push(`| ${entry.target} | ${entry.missing.length === 0 ? '-' : entry.missing.join(', ')} |`);
  lines.push('');
  lines.push('## Semantic classes');
  lines.push('');
  lines.push('| Class | Targets | Status | Meaning | Members |');
  lines.push('| --- | --- | --- | --- | ---: |');
  for (const entry of classes) {
    const status = entry.missingObligation.length === 0 ? 'PARITY' : `GAP ${entry.missingObligation.join('+')}`;
    lines.push(`| ${entry.classId} | ${list(entry.targets)} | ${status} | ${entry.meaning} | ${entry.members.length} |`);
  }
  lines.push('');
  lines.push('## Capability ledger');
  lines.push('');
  lines.push('| Capability | Kind | Catalog targets | Registry targets | Status | Class / note |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const row of [...rows].sort((left, right) => left.capabilityId < right.capabilityId ? -1 : left.capabilityId > right.capabilityId ? 1 : 0)) {
    const note = row.status === 'PARITY' ? '-' : row.note;
    lines.push(`| ${row.capabilityId} | ${row.kind} | ${list(row.catalogTargets)} | ${list(row.registryTargets)} | ${row.status} | ${note} |`);
  }
  lines.push('');
  lines.push('## Parity owed');
  lines.push('');
  lines.push(`Owner: ${authority.parityOwedPolicy?.owner ?? '-'}. ${authority.parityOwedPolicy?.exitCriteria ?? ''}`);
  lines.push('');
  lines.push('| Capability | Missing obligation targets | Reason |');
  lines.push('| --- | --- | --- |');
  for (const row of rows.filter(entry => entry.status === 'PARITY_OWED').sort((left, right) => left.capabilityId < right.capabilityId ? -1 : 1)) {
    lines.push(`| ${row.capabilityId} | ${row.missingObligation.join('+')} | ${row.note} |`);
  }
  lines.push('');
  lines.push('## Naming debt');
  lines.push('');
  if (Object.keys(authority.namingDebt ?? {}).length === 0) lines.push('None.');
  else {
    lines.push('| Capability | Note |');
    lines.push('| --- | --- |');
    for (const [capabilityId, note] of Object.entries(authority.namingDebt ?? {})) lines.push(`| ${capabilityId} | ${note} |`);
  }
  lines.push('');
  lines.push('## Failures');
  lines.push('');
  if (failures.length === 0) lines.push('None.');
  else {
    lines.push('| Code | Subject | Detail |');
    lines.push('| --- | --- | --- |');
    for (const failure of failures) lines.push(`| ${failure.code} | ${failure.subject} | ${failure.detail} |`);
  }
  lines.push('');
  lines.push('## Evidence debt');
  lines.push('');
  lines.push('Conformance references that do not resolve on disk are recorded debt; they are not silently treated as evidence.');
  lines.push('');
  if (debt.length === 0) lines.push('None.');
  else {
    lines.push('| Code | Capability | Target | Reference |');
    lines.push('| --- | --- | --- | --- |');
    for (const entry of [...debt].sort((left, right) => left.capabilityId < right.capabilityId ? -1 : left.capabilityId > right.capabilityId ? 1 : 0)) {
      lines.push(`| ${entry.code} | ${entry.capabilityId} | ${entry.target} | ${entry.ref} |`);
    }
  }
  lines.push('');
  lines.push('## Recorded outside the obligation');
  lines.push('');
  lines.push('Registry suppliers for `go`, `java` and `cpp` are recorded here; they never satisfy an obligation target.');
  lines.push('');
  if (outsideNotes.length === 0) lines.push('None.');
  else {
    lines.push('| Capability | Target | Registry |');
    lines.push('| --- | --- | --- |');
    for (const entry of [...outsideNotes].sort((left, right) => left.capabilityId < right.capabilityId ? -1 : left.capabilityId > right.capabilityId ? 1 : 0)) {
      lines.push(`| ${entry.capabilityId} | ${entry.target} | ${entry.ref} |`);
    }
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

export function checkParity() {
  const ledger = buildLedger();
  let current = false;
  try {
    current = fs.readFileSync(path.join(repositoryRoot, ledgerRef), 'utf8') === ledger.rendered;
  } catch {
    current = false;
  }
  return { current, failures: ledger.failures, debt: ledger.debt, summary: ledger.summary, rendered: ledger.rendered };
}

function main(arguments_) {
  const check = arguments_.includes('--check');
  const write = arguments_.includes('--write');
  const ledger = buildLedger();
  const absolute = path.join(repositoryRoot, ledgerRef);
  if (write) {
    fs.writeFileSync(absolute, ledger.rendered);
    console.log(`WROTE ${ledgerRef}`);
  }
  for (const failure of ledger.failures) console.error(`FAILURE ${failure.code} ${failure.subject} ${failure.detail}`);
  if (check) {
    let current = false;
    try {
      current = fs.readFileSync(absolute, 'utf8') === ledger.rendered;
    } catch {
      current = false;
    }
    if (!current) console.error(`CAPABILITY_PARITY_LEDGER_DRIFT ${ledgerRef}`);
    if (!current || ledger.failures.length > 0) process.exitCode = 1;
  }
  console.log(`capability-parity: ${ledger.rows.length} capabilities, ${ledger.classes.length} classes, ${ledger.failures.length} failures, ${ledger.debt.length} evidence debt, ledger ${write ? 'written' : 'checked'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
