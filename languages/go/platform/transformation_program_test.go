package platform

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSejCommandEnvelopeCorpus(t *testing.T) {
	read := func(name string) []byte {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", filepath.FromSlash(name)))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	const root = "kernel/semantic-authority/consumer/"
	var bundle struct{ AuthorityRef, ProfileRef, AuthorityDigest, ProfileDigest string }
	if err := json.Unmarshal(read(root+"command-envelope.sej.bundle.v1.json"), &bundle); err != nil {
		t.Fatal(err)
	}
	program, err := LoadTransformationProgram(read(root+bundle.AuthorityRef), read(root+bundle.ProfileRef), bundle.AuthorityDigest, bundle.ProfileDigest)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := LoadTransformationProgram([]byte("{}"), read(root+bundle.ProfileRef), bundle.AuthorityDigest, bundle.ProfileDigest); err == nil || err.Error() != "SEJ_AUTHORITY_DIGEST_MISMATCH" {
		t.Fatalf("tamper admitted: %v", err)
	}
	var corpus struct {
		Vectors []struct {
			ID, Entry       string
			Input, Expected json.RawMessage
		}
	}
	if err := json.Unmarshal(read("conformance/corpus/sej/command-envelope.v1.json"), &corpus); err != nil {
		t.Fatal(err)
	}
	for _, vector := range corpus.Vectors {
		t.Run(vector.ID, func(t *testing.T) {
			input, err := DecodeJSON(vector.Input)
			if err != nil {
				t.Fatal(err)
			}
			actual, err := program.Execute(vector.Entry, input)
			if err != nil {
				t.Fatal(err)
			}
			expected, err := DecodeJSON(vector.Expected)
			if err != nil {
				t.Fatal(err)
			}
			a, err := encodeJSONText(canonicalizeValue(normalizeValue(actual)))
			if err != nil {
				t.Fatal(err)
			}
			e, err := encodeJSONText(canonicalizeValue(expected))
			if err != nil {
				t.Fatal(err)
			}
			if a != e {
				t.Fatalf("want %s\ngot %s", e, a)
			}
		})
	}
}

func TestSejGraphDispatchCorpus(t *testing.T) {
	read := func(name string) []byte {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", filepath.FromSlash(name)))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	const root = "kernel/semantic-authority/consumer/"
	var bundle struct{ AuthorityRef, ProfileRef, AuthorityDigest, ProfileDigest string }
	if err := json.Unmarshal(read(root+"graph-dispatch-policy.sej.bundle.v1.json"), &bundle); err != nil {
		t.Fatal(err)
	}
	program, err := LoadTransformationProgram(read(root+bundle.AuthorityRef), read(root+bundle.ProfileRef), bundle.AuthorityDigest, bundle.ProfileDigest)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := LoadTransformationProgram([]byte("{}"), read(root+bundle.ProfileRef), bundle.AuthorityDigest, bundle.ProfileDigest); err == nil || err.Error() != "SEJ_AUTHORITY_DIGEST_MISMATCH" {
		t.Fatalf("tamper admitted: %v", err)
	}
	var corpus struct {
		Vectors []struct {
			ID, Entry, Refused string
			Input, Expected    json.RawMessage
		}
	}
	if err := json.Unmarshal(read("conformance/corpus/sej/graph-dispatch.v1.json"), &corpus); err != nil {
		t.Fatal(err)
	}
	for _, vector := range corpus.Vectors {
		t.Run(vector.ID, func(t *testing.T) {
			input, err := DecodeJSON(vector.Input)
			if err != nil {
				t.Fatal(err)
			}
			actual, err := program.Execute(vector.Entry, input)
			if vector.Refused != "" {
				if err == nil || err.Error() != vector.Refused {
					t.Fatalf("want refusal %s, got %v", vector.Refused, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			expected, err := DecodeJSON(vector.Expected)
			if err != nil {
				t.Fatal(err)
			}
			a, err := encodeJSONText(canonicalizeValue(normalizeValue(actual)))
			if err != nil {
				t.Fatal(err)
			}
			e, err := encodeJSONText(canonicalizeValue(expected))
			if err != nil {
				t.Fatal(err)
			}
			if a != e {
				t.Fatalf("want %s\ngot %s", e, a)
			}
		})
	}
}

func TestSejCommandOutputPolicies(t *testing.T) {
	for _, family := range []string{"command-timing", "command-output"} {
		t.Run(family, func(t *testing.T) {
			read := func(name string) []byte {
				data, err := os.ReadFile(filepath.Join("..", "..", "..", filepath.FromSlash(name)))
				if err != nil {
					t.Fatal(err)
				}
				return data
			}
			const root = "kernel/semantic-authority/consumer/"
			var bundle struct{ AuthorityRef, ProfileRef, AuthorityDigest, ProfileDigest string }
			if err := json.Unmarshal(read(root+family+".sej.bundle.v1.json"), &bundle); err != nil {
				t.Fatal(err)
			}
			program, err := LoadTransformationProgram(read(root+bundle.AuthorityRef), read(root+bundle.ProfileRef), bundle.AuthorityDigest, bundle.ProfileDigest)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := LoadTransformationProgram([]byte("{}"), read(root+bundle.ProfileRef), bundle.AuthorityDigest, bundle.ProfileDigest); err == nil || err.Error() != "SEJ_AUTHORITY_DIGEST_MISMATCH" {
				t.Fatalf("tamper admitted: %v", err)
			}
			var corpus struct {
				Vectors []struct {
					ID, Entry, Refused string
					Input, Expected    json.RawMessage
				}
			}
			if err := json.Unmarshal(read("conformance/corpus/sej/"+family+".v1.json"), &corpus); err != nil {
				t.Fatal(err)
			}
			for _, vector := range corpus.Vectors {
				t.Run(vector.ID, func(t *testing.T) {
					input, err := DecodeJSON(vector.Input)
					if err != nil {
						t.Fatal(err)
					}
					actual, err := program.Execute(vector.Entry, input)
					if vector.Refused != "" {
						if err == nil || err.Error() != vector.Refused {
							t.Fatalf("want refusal %s, got %v", vector.Refused, err)
						}
						return
					}
					if err != nil {
						t.Fatal(err)
					}
					expected, err := DecodeJSON(vector.Expected)
					if err != nil {
						t.Fatal(err)
					}
					a, err := encodeJSONText(canonicalizeValue(normalizeValue(actual)))
					if err != nil {
						t.Fatal(err)
					}
					e, err := encodeJSONText(canonicalizeValue(expected))
					if err != nil {
						t.Fatal(err)
					}
					if a != e {
						t.Fatalf("want %s\ngot %s", e, a)
					}
				})
			}

		})
	}
}

func TestSejAcceptanceCorpus(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	read := func(name string) []byte {
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	var bundle struct{ AuthorityDigest, ProfileDigest string }
	if err := json.Unmarshal(read("kernel/semantic-authority/consumer/kernel-acceptance.sej.bundle.v1.json"), &bundle); err != nil {
		t.Fatal(err)
	}
	profileBytes := read("kernel/semantic-authority/consumer/sej-pure-profile.v1.json")
	start := time.Now()
	program, err := LoadTransformationProgram(read("kernel/semantic-authority/consumer/kernel-acceptance.sej.v1.json"), profileBytes, bundle.AuthorityDigest, bundle.ProfileDigest)
	if err != nil {
		t.Fatal(err)
	}
	coldMs := float64(time.Since(start)) / float64(time.Millisecond)
	if _, err := LoadTransformationProgram([]byte("{}"), profileBytes, bundle.AuthorityDigest, bundle.ProfileDigest); err == nil || err.Error() != "SEJ_AUTHORITY_DIGEST_MISMATCH" {
		t.Fatalf("tamper admitted: %v", err)
	}
	var corpus struct {
		Vectors []struct {
			ID               string            `json:"id"`
			Entry            string            `json:"entry"`
			Input            json.RawMessage   `json:"input"`
			Expected         json.RawMessage   `json:"expected"`
			Refused          string            `json:"refused"`
			Authority        json.RawMessage   `json:"authority"`
			Limits           map[string]int    `json:"limits"`
			DocumentFixtures map[string]string `json:"documentFixtures"`
		} `json:"vectors"`
		Documents map[string][]json.RawMessage `json:"documents"`
	}
	if err := json.Unmarshal(read("conformance/corpus/sej/kernel-acceptance.v1.json"), &corpus); err != nil {
		t.Fatal(err)
	}
	acceptance := corpus.Vectors
	inputs := []any{}
	for _, vector := range acceptance {
		if vector.Entry == "evaluate-delivery" && vector.Refused == "" {
			value, err := DecodeJSON(vector.Input)
			if err != nil {
				t.Fatal(err)
			}
			inputs = append(inputs, value)
		}
	}
	start = time.Now()
	for round := 0; round < 20; round++ {
		for _, input := range inputs {
			if _, err := program.Execute("evaluate-delivery", input); err != nil {
				t.Fatal(err)
			}
		}
	}
	warmMs := float64(time.Since(start)) / float64(time.Millisecond) / float64(20*len(inputs))
	var recipe struct {
		Budgets struct{ ColdLoadMilliseconds, WarmDecisionMeanMilliseconds float64 }
	}
	if err := json.Unmarshal(read("governance/sej-migrations/verification.v1.json"), &recipe); err != nil {
		t.Fatal(err)
	}
	t.Logf("target=go coldMs=%.3f warmMs=%.3f decisions=%d", coldMs, warmMs, 20*len(inputs))
	if coldMs >= recipe.Budgets.ColdLoadMilliseconds || warmMs >= recipe.Budgets.WarmDecisionMeanMilliseconds {
		t.Fatal("SEJ performance budget exceeded")
	}
	corpus.Vectors = nil
	if err := json.Unmarshal(read("conformance/corpus/sej/pure-profile.v1.json"), &corpus); err != nil {
		t.Fatal(err)
	}
	corpus.Vectors = append(acceptance, corpus.Vectors...)
	retained := corpus.Vectors
	corpus.Vectors = nil
	if err := json.Unmarshal(read("conformance/corpus/sej/document-selection.v1.json"), &corpus); err != nil {
		t.Fatal(err)
	}
	corpus.Vectors = append(retained, corpus.Vectors...)
	for _, vector := range corpus.Vectors {
		t.Run(vector.ID, func(t *testing.T) {
			input, err := DecodeJSON(vector.Input)
			if err != nil {
				t.Fatal(err)
			}
			for key, fixture := range vector.DocumentFixtures {
				var source strings.Builder
				for _, part := range corpus.Documents[fixture] {
					var text string
					if json.Unmarshal(part, &text) == nil {
						source.WriteString(text)
					} else {
						var repeat struct {
							Repeat string
							Count  int
						}
						if err := json.Unmarshal(part, &repeat); err != nil {
							t.Fatal(err)
						}
						source.WriteString(strings.Repeat(repeat.Repeat, repeat.Count))
					}
				}
				input.(*jsonObject).set(key, source.String())
			}
			selected := program
			if vector.Authority != nil {
				var profile map[string]any
				if err := json.Unmarshal(profileBytes, &profile); err != nil {
					t.Fatal(err)
				}
				for key, value := range vector.Limits {
					profile["limits"].(map[string]any)[key] = value
				}
				bytes, _ := json.Marshal(profile)
				selected, err = NewTransformationProgram(vector.Authority, bytes)
			}
			var actual any
			if err == nil {
				actual, err = selected.Execute(vector.Entry, input)
			}
			if vector.Refused != "" {
				if err == nil || err.Error() != vector.Refused {
					t.Fatalf("expected %s, got %v", vector.Refused, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			expected, err := DecodeJSON(vector.Expected)
			if err != nil {
				t.Fatal(err)
			}
			a, err := encodeJSONText(canonicalizeValue(normalizeValue(actual)))
			if err != nil {
				t.Fatal(err)
			}
			e, err := encodeJSONText(canonicalizeValue(expected))
			if err != nil {
				t.Fatal(err)
			}
			if a != e {
				t.Fatalf("want %s\ngot  %s", e, a)
			}
		})
	}
}
