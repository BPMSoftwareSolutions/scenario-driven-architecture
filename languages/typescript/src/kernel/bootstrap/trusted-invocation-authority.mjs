import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// The Node implementation of the declared trusted invocation authority
// (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json):
// an opaque trusted context and the resolved invocation framing go in, one
// bounded allow/deny decision comes out. The law is
// `opaque-context-bounded-decision`:
//
//   - The context travels in its own request member, strictly separate from
//     business input; the carrier never interprets it and never merges it into
//     input.
//   - The decision binds the validated subject/session, issuer/audience,
//     expiry and revocation state, the exact namespace/capability/scenario/
//     operation, the authority generation and request digest, the delegated
//     authority and remaining budgets, and the policy identity.
//   - Bearer credentials never travel in the context and are never retained:
//     the context shape is closed, and the decision copies the declared fields
//     only.
//   - A nested invocation inherits a delegated context that may only narrow
//     (scope, budgets), never broaden; the child admission carries the
//     inherited context reference.
//
// The seal is the verified-channel proof: the channel mints the context with
// `sealTrustedInvocationContext` and a key only the verified channel holds.
// The request, the model and catalog text can never manufacture the seal.
// Refusals use the declared vocabulary exactly and are decisions, never
// thrown outcomes; a caller converts a deny decision into its own
// non-execution outcome with `trustedInvocationRefusal`.

export const TRUSTED_INVOCATION_CONTEXT_VERSION = 'sda-trusted-invocation-authority.v1';
export const TRUSTED_INVOCATION_INHERITANCE_VERSION = 'trusted-invocation-inheritance.v1';
export const TRUSTED_INVOCATION_ALLOWED = 'TRUSTED_INVOCATION_ALLOWED';
export const TRUSTED_INVOCATION_REFUSALS = Object.freeze([
  'TRUSTED_CONTEXT_MISSING',
  'TRUSTED_CONTEXT_EXPIRED',
  'TRUSTED_CONTEXT_REVOKED',
  'TRUSTED_CONTEXT_INVALID',
  'TRUSTED_CONTEXT_SCOPE_MISMATCH',
  'TRUSTED_AUTHORITY_STALE',
  'TRUSTED_BUDGET_EXHAUSTED'
]);

const SEAL_ALGORITHM = 'hmac-sha256';
const DIGEST_ALGORITHM = 'sha256';
const SCOPE_MEMBERS = Object.freeze(['namespace', 'capabilityId', 'scenarioId', 'operation']);
const BUDGET_MEMBERS = Object.freeze(['effects', 'steps', 'timeMs']);
const SEALED_MEMBERS = Object.freeze(['contextRef', 'version', 'subject', 'session', 'issuer', 'audience',
  'issuedAt', 'expiresAt', 'scope', 'authority', 'budgets', 'policy', 'delegation', 'seal']);
const INHERITANCE_MEMBERS = Object.freeze(['delegationType', 'inheritedFrom', 'scope', 'budgets', 'authority', 'parent']);
const MAXIMUM_INHERITANCE_DEPTH = 8;
const SIGNATURE_PATTERN = /^[a-f0-9]{64}$/;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmptyString = value => typeof value === 'string' && value.length > 0;
const budgetValue = value => Number.isInteger(value) && value >= 0;
const scopeValue = value => value === null || nonEmptyString(value);
const grantValue = value => value === null || nonEmptyString(value)
  || (Array.isArray(value) && value.length > 0 && value.every(nonEmptyString));
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const hasExactMembers = (value, members) => object(value)
  && Object.keys(value).length === members.length && members.every(member => Object.hasOwn(value, member));

// The canonical serialization the seal and the request digest are computed
// over: sorted keys, no undefined members, identical bytes on every host.
const canonicalJson = value => Array.isArray(value)
  ? '[' + value.map(item => canonicalJson(item)).join(',') + ']'
  : object(value)
    ? '{' + Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}'
    : JSON.stringify(value);

const digestOf = value => DIGEST_ALGORITHM + ':' + createHash(DIGEST_ALGORITHM)
  .update(canonicalJson(value), 'utf8').digest('hex');

// The request digest binds a trusted context to the exact target request. The
// trustedContext member itself is excluded: the channel binds business request
// data, never the context that carries it. Mint and verifier share this one
// function so both sides digest identical bytes.
export function trustedInvocationRequestDigest(request) {
  if (!object(request)) throw new Error('TRUSTED_CONTEXT_INVALID');
  const { trustedContext, ...business } = request;
  return digestOf(business);
}

// The verification material the trusted channel provisions for the runtime:
// the seal key (and optional key id) from the process environment. The
// channel's deployment supplies it; absent material means a carried context
// cannot verify and is refused - never trusted by possession.
export function verificationFromEnvironment() {
  const channelKey = process.env.SDA_TRUSTED_INVOCATION_CHANNEL_KEY;
  if (typeof channelKey !== 'string' || channelKey.length === 0) return null;
  const material = { channelKey };
  const keyId = process.env.SDA_TRUSTED_INVOCATION_KEY_ID;
  if (typeof keyId === 'string' && keyId.length > 0) material.keyId = keyId;
  return material;
}

const channelKeyUsable = key => (typeof key === 'string' && key.length > 0)
  || (Buffer.isBuffer(key) && key.length > 0) || (key instanceof Uint8Array && key.length > 0);

function signatureOver(payload, channelKey) {
  const message = canonicalJson({ ...payload,
    seal: { algorithm: payload.seal.algorithm, keyId: payload.seal.keyId } });
  return createHmac(DIGEST_ALGORITHM, channelKey).update(message, 'utf8').digest('hex');
}

// Mint one sealed trusted context. The channel that owns the verified key calls
// this; the runtime and the caller never do. The signature covers every
// declared member including the seal identity; the signature itself is not
// covered.
export function sealTrustedInvocationContext(claim, channelKey, { keyId = 'trusted-channel' } = {}) {
  if (!object(claim)) throw new Error('TRUSTED_CONTEXT_INVALID');
  if (!channelKeyUsable(channelKey)) throw new Error('TRUSTED_CONTEXT_INVALID');
  const payload = { ...structuredClone(claim),
    seal: { algorithm: SEAL_ALGORITHM, keyId: claim.seal?.keyId ?? keyId, signature: '' } };
  payload.seal.signature = signatureOver(payload, channelKey);
  return payload;
}

const scopeShape = value => hasExactMembers(value, SCOPE_MEMBERS) && SCOPE_MEMBERS.every(member => scopeValue(value[member]));
const grantScopeShape = value => hasExactMembers(value, SCOPE_MEMBERS) && SCOPE_MEMBERS.every(member => grantValue(value[member]));
const authorityShape = value => hasExactMembers(value, ['generation', 'requestDigest'])
  && nonEmptyString(value.generation) && nonEmptyString(value.requestDigest);
const budgetsShape = value => hasExactMembers(value, BUDGET_MEMBERS) && BUDGET_MEMBERS.every(member => budgetValue(value[member]));
const policyShape = value => hasExactMembers(value, ['policyId', 'revision'])
  && nonEmptyString(value.policyId) && (value.revision === null || nonEmptyString(value.revision));
const delegationShape = value => value === null
  || (hasExactMembers(value, ['scope', 'budgets']) && grantScopeShape(value.scope)
    && (value.budgets === null || budgetsShape(value.budgets)));
const sealShape = value => hasExactMembers(value, ['algorithm', 'keyId', 'signature'])
  && value.algorithm === SEAL_ALGORITHM && nonEmptyString(value.keyId) && SIGNATURE_PATTERN.test(value.signature);

function sealedShape(value) {
  return hasExactMembers(value, SEALED_MEMBERS)
    && value.version === TRUSTED_INVOCATION_CONTEXT_VERSION
    && nonEmptyString(value.contextRef) && nonEmptyString(value.subject) && nonEmptyString(value.session)
    && nonEmptyString(value.issuer) && nonEmptyString(value.audience)
    && instant(value.issuedAt) !== null && instant(value.expiresAt) !== null
    && scopeShape(value.scope) && authorityShape(value.authority) && budgetsShape(value.budgets)
    && policyShape(value.policy) && delegationShape(value.delegation) && sealShape(value.seal);
}

function inheritanceShape(value) {
  return hasExactMembers(value, INHERITANCE_MEMBERS)
    && value.delegationType === TRUSTED_INVOCATION_INHERITANCE_VERSION
    && nonEmptyString(value.inheritedFrom)
    && scopeShape(value.scope) && budgetsShape(value.budgets) && authorityShape(value.authority);
}

function sealMatches(payload, material) {
  if (material.keyId !== null && payload.seal.keyId !== material.keyId) return false;
  const expected = signatureOver(payload, material.channelKey);
  const actual = payload.seal.signature;
  return SIGNATURE_PATTERN.test(actual)
    && timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

// The declared shape of the context and its chain is closed: an undeclared
// member is invalid, so a bearer credential cannot ride the context untyped
// and no undeclared material can reach the decision.
function validatedSealedContext(value, material) {
  if (!sealedShape(value)) return { ok: false, reason: 'TRUSTED_CONTEXT_INVALID' };
  if (!sealMatches(value, material)) return { ok: false, reason: 'TRUSTED_CONTEXT_INVALID' };
  return { ok: true, effective: {
    contextRef: value.contextRef,
    subject: value.subject,
    session: value.session,
    issuer: value.issuer,
    audience: value.audience,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    scope: { ...value.scope },
    authority: { ...value.authority },
    budgets: { ...value.budgets },
    policy: { ...value.policy },
    delegation: value.delegation === null ? null : {
      scope: { ...value.delegation.scope },
      budgets: value.delegation.budgets === null ? null : { ...value.delegation.budgets }
    }
  } };
}

// A delegation may only narrow: every requested scope member must fall inside
// the parent's granted scope, every requested budget must stay within the
// parent's remaining budgets and the granted ceilings, and the estate authority
// generation may not be rebound. Scope values are exact or a granted set; a
// null grant means any target, and a null request is only narrower than a null
// grant (it binds nothing, so against a named grant it would broaden).
function grantAdmits(grant, value) {
  if (value === null) return grant === null;
  if (grant === null) return true;
  if (typeof grant === 'string') return value === grant;
  return Array.isArray(grant) && grant.includes(value);
}

function narrowingContained(parent, wrapper) {
  if (wrapper.inheritedFrom !== parent.contextRef) return { ok: false, reason: 'TRUSTED_CONTEXT_INVALID' };
  const grant = parent.delegation;
  if (!object(grant) || !object(grant.scope)) return { ok: false, reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' };
  for (const member of SCOPE_MEMBERS) {
    if (!grantAdmits(grant.scope[member] ?? null, wrapper.scope[member])) {
      return { ok: false, reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' };
    }
  }
  for (const member of BUDGET_MEMBERS) {
    if (wrapper.budgets[member] > parent.budgets[member]) return { ok: false, reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' };
    const ceiling = object(grant.budgets) ? grant.budgets[member] : null;
    if (ceiling !== null && ceiling !== undefined && wrapper.budgets[member] > ceiling) {
      return { ok: false, reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' };
    }
  }
  if (wrapper.authority.generation !== parent.authority.generation) {
    return { ok: false, reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' };
  }
  return { ok: true };
}

function applyNarrowing(parent, wrapper) {
  return { ...parent,
    scope: { ...wrapper.scope },
    budgets: { ...wrapper.budgets },
    authority: { generation: parent.authority.generation, requestDigest: wrapper.authority.requestDigest },
    inheritedFrom: wrapper.inheritedFrom };
}

function resolveContextChain(trustedContext, material) {
  const levels = [];
  let current = trustedContext;
  for (let depth = 0; ; depth++) {
    if (!object(current)) return { ok: false, reason: 'TRUSTED_CONTEXT_INVALID' };
    if (Object.hasOwn(current, 'delegationType')) {
      if (depth >= MAXIMUM_INHERITANCE_DEPTH || !inheritanceShape(current)) {
        return { ok: false, reason: 'TRUSTED_CONTEXT_INVALID' };
      }
      levels.push(current);
      current = current.parent;
      continue;
    }
    const root = validatedSealedContext(current, material);
    if (!root.ok) return root;
    let effective = root.effective;
    for (let index = levels.length - 1; index >= 0; index--) {
      const contained = narrowingContained(effective, levels[index]);
      if (!contained.ok) return contained;
      effective = applyNarrowing(effective, levels[index]);
    }
    return { ok: true, effective };
  }
}

function verificationMaterial(verification, nowInstant) {
  if (!object(verification) || nowInstant === null || !channelKeyUsable(verification.channelKey)) return null;
  const stringSet = value => {
    if (value === undefined || value === null) return new Set();
    return Array.isArray(value) && value.every(nonEmptyString) ? new Set(value) : null;
  };
  const revokedContextRefs = stringSet(verification.revokedContextRefs);
  const revokedSessions = stringSet(verification.revokedSessions);
  const revokedSubjects = stringSet(verification.revokedSubjects);
  if (revokedContextRefs === null || revokedSessions === null || revokedSubjects === null) return null;
  let trustedIssuers = null;
  if (verification.trustedIssuers !== undefined && verification.trustedIssuers !== null) {
    if (!Array.isArray(verification.trustedIssuers) || !verification.trustedIssuers.every(nonEmptyString)) return null;
    trustedIssuers = new Set(verification.trustedIssuers);
  }
  let audience = null;
  if (verification.audience !== undefined && verification.audience !== null) {
    if (!nonEmptyString(verification.audience)) return null;
    audience = verification.audience;
  }
  const consumed = { effects: 0, steps: 0, timeMs: 0 };
  if (verification.consumed !== undefined && verification.consumed !== null) {
    if (!object(verification.consumed)) return null;
    for (const member of BUDGET_MEMBERS) {
      const value = verification.consumed[member];
      if (value === undefined || value === null) continue;
      if (!budgetValue(value)) return null;
      consumed[member] = value;
    }
  }
  return { channelKey: verification.channelKey, keyId: nonEmptyString(verification.keyId) ? verification.keyId : null,
    revokedContextRefs, revokedSessions, revokedSubjects, trustedIssuers, audience, consumed };
}

const framingShape = framing => {
  if (!object(framing)) return null;
  const normalized = {};
  for (const member of SCOPE_MEMBERS) {
    const value = framing[member];
    if (value === undefined || value === null) normalized[member] = null;
    else if (nonEmptyString(value)) normalized[member] = value;
    else return null;
  }
  return normalized;
};

const presentedAuthorityShape = authority => object(authority)
  && nonEmptyString(authority.generation) && nonEmptyString(authority.requestDigest)
  ? { generation: authority.generation, requestDigest: authority.requestDigest } : null;

const scopeAdmits = (scope, framing) => SCOPE_MEMBERS.every(member =>
  scope[member] === null || (framing[member] !== null && framing[member] === scope[member]));

function denyDecision(reason, decidedAt) {
  const record = { disposition: 'deny', reason, decidedAt };
  record.decisionRef = digestOf(record);
  return Object.freeze(record);
}

function allowDecision({ effective, framing, presented, remaining, decidedAt }) {
  const record = {
    disposition: 'allow',
    reason: TRUSTED_INVOCATION_ALLOWED,
    contextRef: effective.contextRef,
    ...(effective.inheritedFrom === undefined ? {} : { inheritedFrom: effective.inheritedFrom }),
    subject: effective.subject,
    session: effective.session,
    issuer: effective.issuer,
    audience: effective.audience,
    issuedAt: effective.issuedAt,
    expiresAt: effective.expiresAt,
    revocation: 'active',
    namespace: framing.namespace,
    capabilityId: framing.capabilityId,
    scenarioId: framing.scenarioId,
    operation: framing.operation,
    authorityGeneration: presented.generation,
    requestDigest: presented.requestDigest,
    budgets: remaining,
    delegated: effective.delegation === null ? null : structuredClone(effective.delegation),
    policy: structuredClone(effective.policy),
    decidedAt
  };
  record.decisionRef = digestOf(record);
  return Object.freeze(record);
}

// Verify one trusted context against the resolved invocation framing and the
// freshly read execution/contract authority generation and request digest.
// The check order is fixed: missing, validity, expiry, revocation, issuer and
// audience, authority freshness, framing scope and request digest, remaining
// budgets. The result is always a frozen bounded decision: an allow bound to
// the declared fields, or a deny whose reason is exactly one declared refusal.
export function verifyTrustedInvocation({ trustedContext, framing, authority, verification } = {}) {
  const nowInstant = verification?.now === undefined || verification?.now === null ? Date.now()
    : (verification.now instanceof Date ? verification.now.getTime() : Date.parse(verification.now));
  const decidedAt = new Date(Number.isFinite(nowInstant) ? nowInstant : Date.now()).toISOString();
  if (trustedContext === undefined || trustedContext === null) return denyDecision('TRUSTED_CONTEXT_MISSING', decidedAt);
  const material = verificationMaterial(verification, Number.isFinite(nowInstant) ? nowInstant : null);
  if (material === null) return denyDecision('TRUSTED_CONTEXT_INVALID', decidedAt);
  const chain = resolveContextChain(trustedContext, material);
  if (!chain.ok) return denyDecision(chain.reason, decidedAt);
  const effective = chain.effective;
  if (instant(effective.expiresAt) <= nowInstant) return denyDecision('TRUSTED_CONTEXT_EXPIRED', decidedAt);
  if (material.revokedContextRefs.has(effective.contextRef) || material.revokedSessions.has(effective.session)
    || material.revokedSubjects.has(effective.subject)) return denyDecision('TRUSTED_CONTEXT_REVOKED', decidedAt);
  if (material.trustedIssuers !== null && !material.trustedIssuers.has(effective.issuer)) {
    return denyDecision('TRUSTED_CONTEXT_INVALID', decidedAt);
  }
  if (material.audience !== null && material.audience !== effective.audience) {
    return denyDecision('TRUSTED_CONTEXT_INVALID', decidedAt);
  }
  const presented = presentedAuthorityShape(authority);
  if (presented === null) return denyDecision('TRUSTED_CONTEXT_INVALID', decidedAt);
  if (presented.generation !== effective.authority.generation) return denyDecision('TRUSTED_AUTHORITY_STALE', decidedAt);
  const resolvedFraming = framingShape(framing);
  if (resolvedFraming === null) return denyDecision('TRUSTED_CONTEXT_INVALID', decidedAt);
  if (!scopeAdmits(effective.scope, resolvedFraming)) return denyDecision('TRUSTED_CONTEXT_SCOPE_MISMATCH', decidedAt);
  if (presented.requestDigest !== effective.authority.requestDigest) {
    return denyDecision('TRUSTED_CONTEXT_SCOPE_MISMATCH', decidedAt);
  }
  const remaining = {};
  for (const member of BUDGET_MEMBERS) remaining[member] = effective.budgets[member] - material.consumed[member];
  if (BUDGET_MEMBERS.some(member => remaining[member] <= 0)) return denyDecision('TRUSTED_BUDGET_EXHAUSTED', decidedAt);
  return allowDecision({ effective, framing: resolvedFraming, presented, remaining, decidedAt });
}

// Build the delegated context for one nested invocation out of a parent's
// verified record. The requested scope and budgets are checked against the
// parent's granted delegation and remaining budgets; a target or budget outside
// the grant is refused with the declared scope refusal before any child read.
// The child admission carries the result's `inheritedFrom` reference.
export function narrowTrustedInvocationContext(verified, narrowing = {}) {
  const decision = verified?.decision;
  const context = verified?.context;
  if (!object(decision) || decision.disposition !== 'allow' || !object(context)
    || !nonEmptyString(decision.contextRef) || !object(decision.budgets) || !nonEmptyString(decision.authorityGeneration)) {
    throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_INVALID' });
  }
  const grant = decision.delegated;
  if (!object(grant) || !object(grant.scope)) {
    throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' });
  }
  const requestedScope = { namespace: null, capabilityId: null, scenarioId: null, operation: null };
  if (narrowing.scope !== undefined) {
    if (!object(narrowing.scope)) throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_INVALID' });
    for (const member of SCOPE_MEMBERS) {
      const value = narrowing.scope[member] ?? null;
      if (!scopeValue(value)) throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_INVALID' });
      requestedScope[member] = value;
    }
  }
  for (const member of SCOPE_MEMBERS) {
    if (!grantAdmits(grant.scope[member] ?? null, requestedScope[member])) {
      throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' });
    }
  }
  const grantedBudgets = object(grant.budgets) ? grant.budgets : null;
  const requestedBudgets = { ...decision.budgets };
  if (narrowing.budgets !== undefined) {
    if (!budgetsShape(narrowing.budgets)) throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_INVALID' });
    for (const member of BUDGET_MEMBERS) requestedBudgets[member] = narrowing.budgets[member];
  } else {
    for (const member of BUDGET_MEMBERS) {
      const ceiling = grantedBudgets === null ? null : grantedBudgets[member];
      if (ceiling !== null && ceiling !== undefined && ceiling < requestedBudgets[member]) requestedBudgets[member] = ceiling;
    }
  }
  for (const member of BUDGET_MEMBERS) {
    if (requestedBudgets[member] > decision.budgets[member]) {
      throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' });
    }
    const ceiling = grantedBudgets === null ? null : grantedBudgets[member];
    if (ceiling !== null && ceiling !== undefined && requestedBudgets[member] > ceiling) {
      throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_SCOPE_MISMATCH' });
    }
  }
  if (!nonEmptyString(narrowing.requestDigest)) {
    throw trustedInvocationRefusal({ disposition: 'deny', reason: 'TRUSTED_CONTEXT_INVALID' });
  }
  return Object.freeze({
    delegationType: TRUSTED_INVOCATION_INHERITANCE_VERSION,
    inheritedFrom: decision.contextRef,
    scope: requestedScope,
    budgets: requestedBudgets,
    authority: { generation: decision.authorityGeneration, requestDigest: narrowing.requestDigest },
    parent: structuredClone(context)
  });
}

// A deny decision as a non-execution outcome: the error message is the exact
// declared refusal and the bounded decision is retained in its details.
export function trustedInvocationRefusal(decision) {
  const reason = nonEmptyString(decision?.reason) ? decision.reason : 'TRUSTED_CONTEXT_INVALID';
  const error = new Error(reason);
  error.details = { decision: structuredClone(decision ?? { disposition: 'deny', reason }) };
  return error;
}
