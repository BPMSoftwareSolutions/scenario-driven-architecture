import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from './database-read-session.mjs';
import { readAuthority } from './authority-read.mjs';
import { invokeDeclaredCapabilityInSession } from './invocation-boot.mjs';
import { resolveChangeInTransaction } from './execute-declared-change.mjs';
import { executePreparedChange } from './declared-change.mjs';
import { verifyDeclaredChange } from './change-verification.mjs';

// The lifecycle preflight on the kernel ground. It applies an authored rollback
// experiment uncommitted inside one pinned read session, reads and invokes the
// selected capability through the kernel's own declared reads and mechanics on
// that same connection, optionally runs declared estate cases, and rolls back:
// nothing is committed, and nothing here is on the invocation path.
//
//   node languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs \
//     <experiment.sql> [capabilityId] [input.json] [estate-cases.json] [bundle.json]
//
// A case invokes a declared capability through the same session and checks its
// declared-graph outcome against `expected` paths; `executeSubject: false` skips
// the invocation. Case fields that named the transitional estate loader's
// operation table or its file-writing materialization (verifyDatabaseCommand,
// verifyExecutionDelivery, verifyWrittenFiles, absentFiles, retainedFiles) are
// not carried: they have no kernel-ground realization and fail loudly.
const redactSecrets = value => {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, member]) =>
      [key, key === 'secret' ? '[REDACTED]' : redactSecrets(member)]));
  }
  return value;
};

// The physical-trace probe observes declared physical effects. It carries no
// credential reader: an environment credential read here would be exactly the
// fallback the vault removed, and vault credentials are observed through the
// vault's own evidence, not by this probe.
function physicalTraceOverrides() {
  if (process.env.SFX_PREFLIGHT_PHYSICAL_TRACE !== '1') return undefined;
  return {
    fetch: async (...args) => {
      try {
        const response = await globalThis.fetch(...args);
        console.log('PHYSICAL EFFECT', JSON.stringify({ operation: 'http-exchange', status: response.status }));
        return response;
      } catch (error) {
        console.log('PHYSICAL EFFECT', JSON.stringify({ operation: 'http-exchange', errorCode: error.cause?.code ?? error.code ?? error.name }));
        throw error;
      }
    }
  };
}

export async function invokeFromTransaction({ experimentFile, declaredChangeFile, declaredChangeMode = 'preflight', capabilityId = 'hello-world-sql', inputFile, casesFile, bundleFile, bootConfiguration } = {}) {
  if (Boolean(experimentFile) === Boolean(declaredChangeFile)) throw new Error('PREFLIGHT_ONE_CHANGE_SOURCE_REQUIRED');
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionCredentialReference, queryRowLimit, requestTimeoutMs, sdaRoot, credentialVault } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: await connectionString(config),
    connectionName: connectionCredentialReference, requestTimeoutMs });
  if (!['preflight', 'verify'].includes(declaredChangeMode)) throw new Error('DECLARED_CHANGE_MODE_INVALID');
  const input = declaredChangeFile ? undefined : JSON.parse(await fs.readFile(inputFile ?? path.resolve('examples/hello-world-sql.request.json'), 'utf8'));
  const changeRequest = declaredChangeFile ? JSON.parse(await fs.readFile(declaredChangeFile, 'utf8')) : null;
  let changePlan;
  let batches = [];
  if (experimentFile) {
    const experiment = await fs.readFile(experimentFile, 'utf8');
    const at = experiment.lastIndexOf('ROLLBACK TRANSACTION;');
    if (at < 0) throw new Error('NO_ROLLBACK_IN_EXPERIMENT');
    batches = experiment.slice(0, at).split(/^\s*GO\s*$/mi).map(batch => batch.trim()).filter(Boolean);
  }
  const effectContextOverrides = physicalTraceOverrides();

  const outcome = { experimentFile, declaredChangeFile, capabilityId, input, readPath: null, result: null };
  try {
    await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
      async (readQuery, sessionEvidence) => {
        if (changePlan) {
          outcome.verification = await verifyDeclaredChange(changePlan, request =>
            invokeDeclaredCapabilityInSession({ request, sdaRoot, credentialVault, readQuery, sessionEvidence, effectContextOverrides, bootConfiguration: config }));
          outcome.result = outcome.verification[0].result;
          return;
        }
        // The preflight reads the capability through the same declared reads as
        // production, on the experiment's uncommitted transaction. The read is
        // evidence of what the kernel resolved; the invocation below executes it.
        const bundle = await readAuthority({ capabilityId }, { query: readQuery, retainObjects: false });
        const selected = bundle.authority.recordsets[0]?.[0];
        if (!selected) throw new Error('CAPABILITY_NOT_FOUND:' + capabilityId);
        if (typeof bundleFile === 'string' && bundleFile.length > 0) {
          await fs.writeFile(path.resolve(bundleFile), JSON.stringify(bundle, null, 2) + '\n');
        }
        outcome.readPath = { selected: { capability_id: selected.capability_id, scenario_id: selected.scenario_id, namespace_id: selected.namespace_id },
          authorityRows: bundle.authority.rowCounts, closureRows: bundle.closure.rowCounts, mechanicRows: bundle.mechanics.rowCounts };

        const execution = await invokeDeclaredCapabilityInSession({ request: { subject: capabilityId, input },
          sdaRoot, credentialVault, readQuery, sessionEvidence, effectContextOverrides, bootConfiguration: config });
        const result = execution.outcome.result;
        outcome.evidence = execution.outcome.evidence;
        outcome.evidence.readSession = sessionEvidence;
        outcome.result = result;
        console.log('DISPOSITION', result.disposition ?? result.contractId);
        console.log('OUTCOME', JSON.stringify(result));
        if (typeof casesFile === 'string' && casesFile.length > 0) {
          const cases = JSON.parse(await fs.readFile(casesFile, 'utf8'));
          outcome.verification = [];
          for (const test of cases) {
            for (const field of ['verifyDatabaseCommand', 'verifyExecutionDelivery', 'verifyWrittenFiles', 'absentFiles', 'retainedFiles']) {
              if (test[field] !== undefined) throw new Error('PREFLIGHT_CASE_NOT_ON_KERNEL_GROUND:' + field + ':' + test.name);
            }
            const caseExecution = test.executeSubject === false ? null
              : await invokeDeclaredCapabilityInSession({ request: { subject: test.capabilityId, input: test.input },
                sdaRoot, credentialVault, readQuery, sessionEvidence, effectContextOverrides, bootConfiguration: config });
            const caseResult = caseExecution?.outcome?.result ?? null;
            outcome.currentCase = { name: test.name, result: caseResult };
            for (const [field, expected] of Object.entries(test.expected ?? {})) {
              const actual = field.split('.').reduce((value, key) => value?.[key], caseResult);
              assert.deepEqual(actual, expected, test.name + ': ' + field);
            }
            for (const field of test.absent ?? []) {
              assert.equal(field.split('.').reduce((value, key) => value?.[key], caseResult), undefined, test.name + ': ' + field);
            }
            outcome.verification.push({ name: test.name, disposition: 'PASSED' });
            delete outcome.currentCase;
            console.log('VERIFIED', test.name);
          }
        }
      },
      { beforePin: async tx => {
        if (changeRequest) {
          const resolved = await resolveChangeInTransaction({ transaction: tx, sql, request: changeRequest });
          changePlan = resolved.plan;
          if (declaredChangeMode === 'preflight') outcome.change = await executePreparedChange(changePlan, { transaction: tx, sql });
        }
        else for (const batch of batches) await new sql.Request(tx).batch(batch);
        console.log(changeRequest && declaredChangeMode === 'verify' ? 'DECLARED VERIFICATION PINNED' : 'EXPERIMENT APPLIED (uncommitted)');
      }, isolationLevel: changeRequest ? sql.ISOLATION_LEVEL.SERIALIZABLE : undefined });
  } catch (error) {
    outcome.error = { message: error.message, stack: error.stack };
  }
  return outcome;
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const [experimentFile, capabilityId, inputFile, casesFile, bundleFile] = process.argv.slice(2);
  if (!experimentFile) {
    console.error('usage: node languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs <migration.sql> [capabilityId] [input.json] [estate-cases.json] [bundle.json]');
    process.exitCode = 2;
  } else {
    invokeFromTransaction({ experimentFile, capabilityId, inputFile, casesFile, bundleFile }).then(outcome => {
      if (outcome.error) console.error('INVOKE FAILED:', outcome.error.message);
      console.log('RESULT', JSON.stringify(redactSecrets(outcome)));
      if (outcome.error) process.exitCode = 1;
    }).catch(error => {
      console.error('INVOKE FAILED:', error.message);
      process.exitCode = 1;
    });
  }
}
