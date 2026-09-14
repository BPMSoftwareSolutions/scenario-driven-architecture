package conformance

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

func TestFilesystemArtifactStoreGraphProvider(t *testing.T) {
	root := t.TempDir()
	marker := "sda-filesystem-artifact-store-test-root"
	markerBytes, err := json.Marshal(map[string]any{"marker": marker, "root": root})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".sda-test-artifact-root.json"), markerBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	configuration := map[string]any{
		"contentPath": "payload.content",
		"targetPath":  "publicationReference",
		"directory":   "artifacts",
		"logicalName": "artifact.json",
	}
	input := map[string]any{
		"payload":              map[string]any{"content": "artifact-content"},
		"publicationReference": map[string]any{},
	}
	context := map[string]any{
		"rootExecutionId": "execution:artifact-store",
		"testArtifactContext": map[string]any{
			"testExecution":          true,
			"testArtifactRoot":       root,
			"testArtifactRootMarker": marker,
		},
	}
	result, err := platform.StoreArtifact(configuration, input, context)
	if err != nil {
		t.Fatal(err)
	}
	reference, ok := result.(map[string]any)["publicationReference"].(map[string]any)
	if !ok {
		t.Fatalf("reference: %#v", result)
	}
	resolvedRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	expectedPath := filepath.Join(resolvedRoot, "artifacts", "artifact.json")
	if reference["path"] != expectedPath {
		t.Fatalf("path: %v", reference["path"])
	}
	written, err := os.ReadFile(expectedPath)
	if err != nil || string(written) != "artifact-content" {
		t.Fatalf("content: %q %v", written, err)
	}
	digest := sha256.Sum256([]byte("artifact-content"))
	expectedDigest := hex.EncodeToString(digest[:])
	if expectedDigest != "e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed" {
		t.Fatalf("fixture digest: %s", expectedDigest)
	}
	if reference["sha256"] != expectedDigest {
		t.Fatalf("sha256: %v", reference["sha256"])
	}
	if reference["byteSha256"] != "sha256:"+expectedDigest {
		t.Fatalf("byteSha256: %v", reference["byteSha256"])
	}
	if reference["byteLength"] != 16 {
		t.Fatalf("byteLength: %v", reference["byteLength"])
	}
}
