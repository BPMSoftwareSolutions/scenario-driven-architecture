import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import { expandEnvironmentReferences } from '../../../runtimes/node/native-mechanic-primitives.mjs';

// Only this host's vault account can cross the Keychain boundary. Arguments
// containing key material are never retained in process testimony.
export function isVaultKeychainCommand(file, args, credentialVault) {
  if (file !== '/usr/bin/security' || !Array.isArray(args)
    || credentialVault?.realization?.providerProfileId !== 'macos-keychain-credential-store-provider'
    || typeof credentialVault.storeLocator !== 'string') return false;
  const reference = createHash('sha256').update(path.resolve(
    expandEnvironmentReferences(credentialVault.storeLocator)).toLowerCase()).digest('hex').slice(0, 32);
  return (args.length === 6 && args[0] === 'find-generic-password'
    && args[1] === '-a' && args[2] === reference && args[3] === '-s'
    && args[4] === 'sfx-credential-vault' && args[5] === '-w')
    || (args.length === 8 && args[0] === 'add-generic-password' && args[1] === '-U'
      && args[2] === '-a' && args[3] === reference && args[4] === '-s'
      && args[5] === 'sfx-credential-vault' && args[6] === '-w'
      && typeof args[7] === 'string' && /^[A-Za-z0-9+/]{43}=$/u.test(args[7]));
}

export function isVaultSecretServiceCommand(file, args, credentialVault) {
  if (file !== 'secret-tool' || !Array.isArray(args)
    || credentialVault?.realization?.providerProfileId !== 'linux-secret-service-credential-store-provider'
    || typeof credentialVault.storeLocator !== 'string') return false;
  const reference = createHash('sha256').update(path.resolve(
    expandEnvironmentReferences(credentialVault.storeLocator)).toLowerCase()).digest('hex').slice(0, 32);
  // Boot provisioning creates the key. Executions may only retrieve the selected
  // vault's key; arbitrary Secret Service reads and writes remain unbound.
  return args.length === 5 && args[0] === 'lookup' && args[1] === 'service'
    && args[2] === 'sfx-credential-vault' && args[3] === 'key' && args[4] === reference;
}

// Storage proof controls for this candidate provider, not a hostile-code sandbox.
// After database boot, the host vault's bounded Keychain operations, planner's
// read-only revision read and checked consumer providers may leave the process.
// General child-process calls and unrestricted filesystem writes remain disabled.
export function restrictMemoryProcess({ sdaRoot, credentialVault }) {
  if (!process.permission || process.permission.has('fs.write')) throw new Error('FILESYSTEM_WRITES_MUST_BE_DISABLED');
  // The memory-only pinned session forbids retained objects and receipts, so no
  // expanded-body cache path is part of the kernel ground to forbid here.
  const forbidden = [path.resolve('embodiments')];
  if (forbidden.some(root => process.permission.has('fs.read', root))) throw new Error('CAPABILITY_CACHE_READS_MUST_BE_DISABLED');
  const childCalls = [];
  const execFileSync = childProcess.execFileSync;
  const spawn = childProcess.spawn;
  const patterns = [
    ['rev-parse', 'HEAD']
  ];
  childProcess.execFileSync = (file, args, options) => {
    if ((isVaultKeychainCommand(file, args, credentialVault) || isVaultSecretServiceCommand(file, args, credentialVault)) && options?.shell !== true) {
      childCalls.push({ executable: file, operation: args[0], service: 'sfx-credential-vault' });
      return execFileSync(file, args, { ...options, shell: false });
    }
    if (file !== 'git' || path.resolve(options?.cwd ?? '.') !== path.resolve(sdaRoot)
      || !patterns.some(pattern => pattern.length === args?.length && pattern.every((value, i) =>
        value === null ? /^[0-9a-f]{40}$/.test(args[i]) : value === args[i]))) throw new Error('CHILD_COMMAND_UNBOUND');
    childCalls.push({ executable: file, args, cwd: options.cwd });
    return execFileSync(file, args, { ...options, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  };
  for (const method of ['exec', 'execSync', 'execFile', 'spawn', 'spawnSync', 'fork']) {
    childProcess[method] = () => { throw new Error('CHILD_PROCESS_UNBOUND:' + method); };
  }
  syncBuiltinESMExports();
  const evidence = { fsWriteAllowed: false, expandedBodyReadAllowed: false, databaseCacheReadAllowed: false, childCalls };
  // Only the provider reader receives this function, after validating the source
  // and every dependency against database authority. It is not an input field.
  Object.defineProperty(evidence, 'spawnDeclared', { value: (file, args, options) => {
    if (options?.shell !== false || path.resolve(options.cwd) !== path.resolve(sdaRoot))
      throw new Error('CHILD_COMMAND_UNBOUND');
    childCalls.push({ executable: file, argumentsDigest: 'sha256:' + createHash('sha256').update(JSON.stringify(args)).digest('hex'), cwd: options.cwd });
    return spawn(file, args, { ...options, windowsHide: true });
  } });
  return evidence;
}
