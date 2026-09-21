import fs from "node:fs";
import { loadTransformationProgram } from "../semantic-transformation-program.mjs";

// The pinned graph-dispatch authority, its bundle and the admitted pure
// execution profile are loaded from the kernel's consumer authority directory
// exactly the way the other SEJ consumers load them. Every scheduling policy
// decision (admission, planning, completion reduction, join admission) comes
// from this shared SEJ program; this host only supplies declared host facts.
const CONSUMER_DIRECTORY = new URL("../../../../../kernel/semantic-authority/consumer/", import.meta.url);
const BUNDLE_FILENAME = "graph-dispatch-policy.sej.bundle.v1.json";

// The Node host's single declared capacity fact. A host with different physical
// capacity changes these constants, not the SEJ policy.
export const HOST_MAXIMUM_ACTIVE_BRANCHES = 8;
export const HOST_MAXIMUM_IN_FLIGHT_EFFECTS = 8;

// The execution features this host admits. A declaration outside this list
// never reaches a provider.
export const ADMITTED_EXECUTION_FEATURES = Object.freeze(["declared-concurrent-dispatch.v1"]);

let program;
function dispatchProgram() {
    if (program === undefined) {
        const bundle = JSON.parse(fs.readFileSync(new URL(BUNDLE_FILENAME, CONSUMER_DIRECTORY), "utf8"));
        const authorityBytes = fs.readFileSync(new URL(bundle.authorityRef, CONSUMER_DIRECTORY));
        const profileBytes = fs.readFileSync(new URL(bundle.profileRef, CONSUMER_DIRECTORY));
        program = loadTransformationProgram(authorityBytes, profileBytes, bundle);
    }
    return program;
}

export function admitsExecutionFeature(feature) {
    return ADMITTED_EXECUTION_FEATURES.includes(feature);
}

// The shared admit-dispatch entry: graph-v2 dispatch declarations are admitted
// against the host's declared features and ceilings before any provider runs.
export function admitDispatch(dispatchAuthorities, requiredExecutionFeatures) {
    return dispatchProgram().execute("admit-dispatch", {
        requiredExecutionFeatures,
        featureSupport: [...ADMITTED_EXECUTION_FEATURES],
        hostCeilings: {
            maximumActiveBranches: HOST_MAXIMUM_ACTIVE_BRANCHES,
            maximumInFlightEffects: HOST_MAXIMUM_IN_FLIGHT_EFFECTS
        },
        dispatchAuthorities
    });
}

// The shared plan-dispatch entry: one authority, its ready descriptors, the
// active/branch/effect permit facts, and the cancellation/deadline facts in,
// the exact start decision out.
export function planDispatch(dispatchAuthority, ready, activeCount, availableBranchPermits, availableEffectPermits, cancelled, deadlineExpired) {
    return dispatchProgram().execute("plan-dispatch", {
        dispatchAuthority,
        ready,
        activeCount,
        availableBranchPermits,
        availableEffectPermits,
        cancelled,
        deadlineExpired
    });
}

// The shared reduce-completion entry: one terminal settlement and the current
// slot state in, the updated state and join ruling out.
export function reduceCompletion(dispatchAuthority, joinAuthority, completion, state) {
    return dispatchProgram().execute("reduce-completion", {
        dispatchAuthority,
        joinAuthority,
        completion,
        state
    });
}

// The shared admit-join entry: named slot settlements in, the wait/admitted
// ruling out.
export function admitJoin(joinAuthority, slots) {
    return dispatchProgram().execute("admit-join", {
        joinAuthority,
        slots
    });
}
