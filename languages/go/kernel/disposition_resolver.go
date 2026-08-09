package kernel

import "github.com/openai/scenario-driven-architecture/languages/go/generated"

// CanonicalDispositionResolver derives successful disposition solely from outcome authority.
type CanonicalDispositionResolver struct{}

func (CanonicalDispositionResolver) Resolve(scenario generated.Scenario, _ any) generated.Disposition {
	if scenario.Outcome.Terminal != nil && *scenario.Outcome.Terminal {
		return generated.DispositionTerminated
	}
	return generated.DispositionCompleted
}
