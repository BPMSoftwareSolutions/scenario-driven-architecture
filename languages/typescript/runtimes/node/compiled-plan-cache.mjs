import { createHash } from "node:crypto";
// A cycle the module graph admits: neither module uses the other at load.
import { compileThrough } from "./semantic-execution-graph-compilation-provider.mjs";

// The process's compiled plans (rules P1-P5 of
// kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json).
// A compiled plan is a function of the declared sources alone (U12), so a
// resident kernel compiles each distinct declared source once and serves every
// later compile of it from here. The key is the SHA-256 of the declared
// sources; the plans held are bounded by a byte budget, least recently used
// first out. Memory only: no declaration, session or provider is known here.
export function createCompiledPlanCache(budgetBytes) {
  const entries = new Map();
  let heldBytes = 0;
  let hits = 0;
  let misses = 0;
  return {
    get hits() { return hits; },
    get misses() { return misses; },
    get count() { return entries.size; },
    get heldBytes() { return heldBytes; },
    // The cache's account as a JSON value: plans held, hits, misses, bytes held.
    statistics() {
      return { count: entries.size, hits, misses, heldBytes };
    },
    // The receipt of one compile of the input's declared sources through this
    // cache: the served plan's canonical graph digest, the invocation input it
    // carries, and the cache's account after the compile.
    compileReceipt(input) {
      const plan = compileThrough(this, input);
      return {
        canonicalGraphDigest: plan.canonicalGraphDigest,
        ...(Object.hasOwn(plan, "input") ? { input: plan.input } : {}),
        statistics: this.statistics()
      };
    },
    clear() {
      entries.clear();
      heldBytes = 0;
      hits = 0;
      misses = 0;
    },
    // The compiler's output and canonical graph digest for these declared
    // sources: the held plan when there is one, else compile()'s, which is held
    // when it fits the budget. The caller owns what it receives.
    resolve(sources, compile) {
      const key = createHash("sha256").update(JSON.stringify(sources)).digest("hex");
      const held = entries.get(key);
      if (held !== undefined) {
        entries.delete(key);
        entries.set(key, held);
        hits += 1;
        return { compiled: JSON.parse(held.text), digest: held.digest };
      }
      misses += 1;
      const { compiled, digest } = compile();
      const text = JSON.stringify(compiled);
      const bytes = Buffer.byteLength(text, "utf8");
      if (bytes > budgetBytes || entries.has(key)) return { compiled, digest };
      entries.set(key, { text, digest, bytes });
      heldBytes += bytes;
      for (const [oldestKey, oldest] of entries) {
        if (heldBytes <= budgetBytes) break;
        entries.delete(oldestKey);
        heldBytes -= oldest.bytes;
      }
      return { compiled, digest };
    }
  };
}

// The resident process's cache: 32 MiB of serialized plans.
export const compiledPlanCache = createCompiledPlanCache(32 * 1024 * 1024);
