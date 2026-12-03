import { createDeclaredReads } from './declared-read-port.mjs';
import { declarationsFor } from './declaration-cache.mjs';

// The CLI provider declares the execution capability and its carrier mappings.
// The authority reader declares the default target. Neither is chosen here.
// Both recordsets come with the declared execution-delivery read, which
// resolves through the envelope's declaration cache like the authority read.
export function readExecutionDelivery(context) {
  return declarationsFor(context.readQuery ?? context.dataAccess)
    .resolve({ read: 'execution-delivery' }, () => readDeclaredDelivery(context));
}

async function readDeclaredDelivery(context) {
  const dataAccess = context.dataAccess ?? createDeclaredReads({ query: context.readQuery });
  const result = await dataAccess.read('execution-delivery', undefined, { retainObjects: false, rowLimit: 100 });
  if (result.truncated || result.recordsets[0].length !== 1 || result.recordsets[1].length !== 1)
    throw new Error('EXECUTION_DELIVERY_NOT_RESOLVED');
  const declaration = JSON.parse(result.recordsets[0][0].configuration);
  const defaultTarget = result.recordsets[1][0].default_target;
  if (typeof declaration.capabilityId !== 'string' || !declaration.requestExpression || !declaration.resultExpression
      || typeof defaultTarget !== 'string' || !defaultTarget) throw new Error('EXECUTION_DELIVERY_NOT_RESOLVED');
  return { ...declaration, defaultTarget, providerId: result.recordsets[0][0].provider_id,
    snapshotId: result.snapshotId, projectionDigest: result.projectionDigest, viewDefinitionDigest: result.viewDefinitionDigest };
}
