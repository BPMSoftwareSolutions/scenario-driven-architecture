package platform

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
)

// GraphDispatchPolicy is the pinned graph-dispatch policy host. Every dispatch
// decision comes from the shared SEJ authority (admit-dispatch, plan-dispatch,
// reduce-completion, admit-join); this adapter only supplies host facts (the
// admitted execution features, the declared host capacity ceilings, the graph
// declarations) and returns the resolver's ruling. Refusals propagate as
// *Refusal carrying the shared refusal codes.
type GraphDispatchPolicy struct{}

// The Go host's single declared capacity fact. A host with different physical
// capacity changes these constants, not the SEJ policy.
const (
	hostMaximumActiveBranches  = 8
	hostMaximumInFlightEffects = 8
)

// admittedExecutionFeatures is the execution-feature set this host admits. A
// declaration outside this list never reaches a provider.
var admittedExecutionFeatures = []string{"declared-concurrent-dispatch.v1"}

const graphDispatchBundleFilename = "graph-dispatch-policy.sej.bundle.v1.json"

var (
	graphDispatchProgramOnce sync.Once
	graphDispatchProgram     *TransformationProgram
	graphDispatchProgramErr  error
)

// AdmitsExecutionFeature reports whether this host admits the declared feature.
func AdmitsExecutionFeature(feature string) bool {
	for _, admitted := range admittedExecutionFeatures {
		if admitted == feature {
			return true
		}
	}
	return false
}

// graphDispatchConsumerDirectory resolves the pinned authority directory by
// walking up from this package until the kernel's consumer directory appears.
func graphDispatchConsumerDirectory() (string, error) {
	if _, file, _, ok := runtime.Caller(0); ok && filepath.IsAbs(file) {
		if directory, found := walkUpForConsumerDirectory(filepath.Dir(file)); found {
			return directory, nil
		}
	}
	if working, err := os.Getwd(); err == nil {
		if directory, found := walkUpForConsumerDirectory(working); found {
			return directory, nil
		}
	}
	return "", fmt.Errorf("GRAPH_DISPATCH_CONSUMER_DIRECTORY_MISSING")
}

func walkUpForConsumerDirectory(start string) (string, bool) {
	directory := filepath.Clean(start)
	for {
		candidate := filepath.Join(directory, "kernel", "semantic-authority", "consumer")
		if info, err := os.Stat(candidate); err == nil && info.IsDir() {
			return candidate, true
		}
		parent := filepath.Dir(directory)
		if parent == directory {
			return "", false
		}
		directory = parent
	}
}

func graphDispatchProgramForPolicy() (*TransformationProgram, error) {
	graphDispatchProgramOnce.Do(func() {
		directory, err := graphDispatchConsumerDirectory()
		if err != nil {
			graphDispatchProgramErr = err
			return
		}
		var bundle struct {
			AuthorityRef    string `json:"authorityRef"`
			ProfileRef      string `json:"profileRef"`
			AuthorityDigest string `json:"authorityDigest"`
			ProfileDigest   string `json:"profileDigest"`
		}
		bundleBytes, err := os.ReadFile(filepath.Join(directory, graphDispatchBundleFilename))
		if err != nil {
			graphDispatchProgramErr = err
			return
		}
		if err := json.Unmarshal(bundleBytes, &bundle); err != nil {
			graphDispatchProgramErr = err
			return
		}
		authority, err := os.ReadFile(filepath.Join(directory, filepath.FromSlash(bundle.AuthorityRef)))
		if err != nil {
			graphDispatchProgramErr = err
			return
		}
		profile, err := os.ReadFile(filepath.Join(directory, filepath.FromSlash(bundle.ProfileRef)))
		if err != nil {
			graphDispatchProgramErr = err
			return
		}
		graphDispatchProgram, graphDispatchProgramErr = LoadTransformationProgram(
			authority, profile, bundle.AuthorityDigest, bundle.ProfileDigest,
		)
	})
	if graphDispatchProgramErr != nil {
		return nil, graphDispatchProgramErr
	}
	return graphDispatchProgram, nil
}

func executeGraphDispatchEntry(entry string, input map[string]any) (map[string]any, error) {
	program, err := graphDispatchProgramForPolicy()
	if err != nil {
		return nil, err
	}
	result, err := program.Execute(entry, input)
	if err != nil {
		return nil, err
	}
	object, ok := result.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("SEJ_ENTRY_RESULT_REJECTED: '%s'.", entry)
	}
	return object, nil
}

// Admit is the shared admit-dispatch entry: graph-v2 dispatch declarations are
// admitted against the host's declared features and ceilings before any
// provider runs.
func (GraphDispatchPolicy) Admit(dispatchAuthorities []any, requiredExecutionFeatures []any) (map[string]any, error) {
	support := make([]any, 0, len(admittedExecutionFeatures))
	for _, feature := range admittedExecutionFeatures {
		support = append(support, feature)
	}
	return executeGraphDispatchEntry("admit-dispatch", map[string]any{
		"requiredExecutionFeatures": requiredExecutionFeatures,
		"featureSupport":            support,
		"hostCeilings": map[string]any{
			"maximumActiveBranches":  hostMaximumActiveBranches,
			"maximumInFlightEffects": hostMaximumInFlightEffects,
		},
		"dispatchAuthorities": dispatchAuthorities,
	})
}

// Plan is the shared plan-dispatch entry: one authority, its ready
// descriptors, the active/branch/effect permit facts, and the
// cancellation/deadline facts in, the exact start decision out.
func (GraphDispatchPolicy) Plan(
	dispatchAuthority map[string]any,
	ready []any,
	activeCount int,
	availableBranchPermits int,
	availableEffectPermits int,
	cancelled bool,
	deadlineExpired bool,
) (map[string]any, error) {
	return executeGraphDispatchEntry("plan-dispatch", map[string]any{
		"dispatchAuthority":      dispatchAuthority,
		"ready":                  ready,
		"activeCount":            activeCount,
		"availableBranchPermits": availableBranchPermits,
		"availableEffectPermits": availableEffectPermits,
		"cancelled":              cancelled,
		"deadlineExpired":        deadlineExpired,
	})
}

// Reduce is the shared reduce-completion entry: one terminal settlement and
// the current slot state in, the updated state and join ruling out.
func (GraphDispatchPolicy) Reduce(
	dispatchAuthority map[string]any,
	joinAuthority map[string]any,
	completion map[string]any,
	state map[string]any,
) (map[string]any, error) {
	return executeGraphDispatchEntry("reduce-completion", map[string]any{
		"dispatchAuthority": dispatchAuthority,
		"joinAuthority":     joinAuthority,
		"completion":        completion,
		"state":             state,
	})
}

// Join is the shared admit-join entry: named slot settlements in, the
// wait/admitted ruling out.
func (GraphDispatchPolicy) Join(joinAuthority map[string]any, slots map[string]any) (map[string]any, error) {
	return executeGraphDispatchEntry("admit-join", map[string]any{
		"joinAuthority": joinAuthority,
		"slots":         slots,
	})
}
