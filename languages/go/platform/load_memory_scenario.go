package platform

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	MemoryScenarioOrigin     = "sidefx-memory://body/"
	memoryScenarioModulePath = "sda.memory/body"
)

type MemoryFile struct {
	RelativePath string `json:"relativePath"`
	Content      string `json:"content"`
	Digest       string `json:"digest"`
}

type MemoryReceiptPlan struct {
	ScenarioId string `json:"scenarioId"`
}

type MemoryReceipt struct {
	Base string            `json:"base"`
	Plan MemoryReceiptPlan `json:"plan"`
}

type MemoryAdmittedDependency struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

type MemoryPlan struct {
	Files                        []MemoryFile               `json:"files"`
	Receipts                     []MemoryReceipt            `json:"receipts"`
	SelectedScenarioId           string                     `json:"selectedScenarioId"`
	AdmittedExternalDependencies []MemoryAdmittedDependency `json:"admittedExternalDependencies"`
}

type MemoryAccess struct {
	Kind      string `json:"kind"`
	Id        string `json:"id,omitempty"`
	Digest    string `json:"digest,omitempty"`
	Specifier string `json:"specifier,omitempty"`
	Version   string `json:"version,omitempty"`
}

type MemoryModuleEvidence struct {
	Id     string `json:"id"`
	Digest string `json:"digest"`
}

type MemoryExternalDependency struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

type MemoryScenario struct {
	CreateScenario       func(any) (any, error)
	Accesses             []MemoryAccess
	Modules              []MemoryModuleEvidence
	ExternalDependencies []MemoryExternalDependency
}

type memoryResource struct {
	file MemoryFile
	id   string
}

type memoryDeclaredDependency struct {
	Name    string
	Version string
}

func MemoryScenarioDigest(content string) string {
	digest := sha256.Sum256([]byte(content))
	return "sha256:" + hex.EncodeToString(digest[:])
}

func LoadMemoryScenario(plan MemoryPlan) (*MemoryScenario, error) {
	resources := []memoryResource{}
	seen := map[string]bool{}
	for _, file := range plan.Files {
		if !strings.Contains(file.RelativePath, "/body/") {
			continue
		}
		id, err := memoryResourceId(file.RelativePath)
		if err != nil {
			return nil, err
		}
		if seen[id] {
			return nil, errors.New("MEMORY_RESOURCE_COLLISION")
		}
		if MemoryScenarioDigest(file.Content) != file.Digest {
			return nil, fmt.Errorf("MEMORY_RESOURCE_DIGEST_MISMATCH:%s", file.RelativePath)
		}
		seen[id] = true
		resources = append(resources, memoryResource{file: file, id: id})
	}

	workDirectory, err := os.MkdirTemp("", "sda-memory-scenario-*")
	if err != nil {
		return nil, err
	}
	modulePath := memoryScenarioModulePath
	goModDeclared := false
	for _, item := range resources {
		target := filepath.Join(workDirectory, filepath.FromSlash(memoryBodySuffix(item.file.RelativePath)))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			os.RemoveAll(workDirectory)
			return nil, err
		}
		if err := os.WriteFile(target, []byte(item.file.Content), 0o644); err != nil {
			os.RemoveAll(workDirectory)
			return nil, err
		}
		if filepath.Dir(target) == workDirectory && filepath.Base(target) == "go.mod" {
			goModDeclared = true
			if declared := memoryModulePath(item.file.Content); declared != "" {
				modulePath = declared
			}
		}
	}
	if !goModDeclared {
		content := "module " + modulePath + "\n\ngo 1.21\n"
		if err := os.WriteFile(filepath.Join(workDirectory, "go.mod"), []byte(content), 0o644); err != nil {
			os.RemoveAll(workDirectory)
			return nil, err
		}
	}

	accesses := []MemoryAccess{}
	modules := []MemoryModuleEvidence{}
	for _, item := range resources {
		if !strings.HasSuffix(item.file.RelativePath, ".go") {
			continue
		}
		accesses = append(accesses, MemoryAccess{Kind: "resource", Id: item.id, Digest: item.file.Digest})
		modules = append(modules, MemoryModuleEvidence{Id: item.id, Digest: item.file.Digest})
	}

	external, dependencyAccesses, err := memoryExternalDependencies(resources, plan.AdmittedExternalDependencies, workDirectory)
	if err != nil {
		os.RemoveAll(workDirectory)
		return nil, err
	}
	accesses = append(accesses, dependencyAccesses...)

	// The plan's files and dependencies are admitted before the selected
	// scenario is resolved, in the order every kernel refuses them.
	entry, err := memorySelectedReceipt(plan)
	if err != nil {
		os.RemoveAll(workDirectory)
		return nil, err
	}
	entryRelative := entry.Base + "/body/composition.go"
	entryId := MemoryScenarioOrigin + entryRelative
	if !seen[entryId] {
		os.RemoveAll(workDirectory)
		return nil, fmt.Errorf("MEMORY_RESOURCE_UNAVAILABLE:%s", entryId)
	}

	entryDirectory := filepath.Dir(filepath.Join(workDirectory, filepath.FromSlash(memoryBodySuffix(entryRelative))))
	if !memoryPackageDeclaresCreateScenario(entryDirectory) {
		os.RemoveAll(workDirectory)
		return nil, errors.New("MEMORY_COMPOSITION_ENTRY_MISSING")
	}

	harnessDirectory := filepath.Join(workDirectory, "sda-memory-harness")
	if err := os.MkdirAll(harnessDirectory, 0o755); err != nil {
		os.RemoveAll(workDirectory)
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(harnessDirectory, "main.go"), []byte(memoryHarnessSource(modulePath)), 0o644); err != nil {
		os.RemoveAll(workDirectory)
		return nil, err
	}
	binary, err := memoryBuildHarness(harnessDirectory)
	if err != nil {
		os.RemoveAll(workDirectory)
		return nil, err
	}
	os.RemoveAll(workDirectory)

	createScenario := func(argument any) (any, error) {
		return memoryExecuteHarness(binary, argument)
	}

	return &MemoryScenario{
		CreateScenario:       createScenario,
		Accesses:             accesses,
		Modules:              modules,
		ExternalDependencies: external,
	}, nil
}

// LoadMemoryScenarioDocument loads a plan given as decoded JSON, in either
// object representation of the platform: the JSON boundary node, python, java
// and csharp take (conformance/suites/memory-scenario-loader.v1.json).
func LoadMemoryScenarioDocument(plan any) (*MemoryScenario, error) {
	encoded, err := json.Marshal(hostDeepCopy(plan))
	if err != nil {
		return nil, err
	}
	var declared MemoryPlan
	if err := json.Unmarshal(encoded, &declared); err != nil {
		return nil, err
	}
	return LoadMemoryScenario(declared)
}

func memoryResourceId(relativePath string) (string, error) {
	if strings.HasPrefix(relativePath, "/") || strings.Contains(relativePath, "?") || strings.Contains(relativePath, "#") {
		return "", errors.New("MEMORY_RESOURCE_PATH_INVALID")
	}
	for _, segment := range strings.Split(relativePath, "/") {
		if segment == ".." {
			return "", errors.New("MEMORY_RESOURCE_PATH_INVALID")
		}
	}
	return MemoryScenarioOrigin + relativePath, nil
}

func memoryBodySuffix(relativePath string) string {
	index := strings.Index(relativePath, "/body/")
	if index < 0 {
		return relativePath
	}
	return relativePath[index+len("/body/"):]
}

func memorySelectedReceipt(plan MemoryPlan) (MemoryReceipt, error) {
	for _, receipt := range plan.Receipts {
		if receipt.Plan.ScenarioId == plan.SelectedScenarioId {
			return receipt, nil
		}
	}
	return MemoryReceipt{}, errors.New("MEMORY_SELECTED_SCENARIO_MISSING")
}

func memoryExternalDependencies(resources []memoryResource, admittedDeclarations []MemoryAdmittedDependency, moduleDirectory string) ([]MemoryExternalDependency, []MemoryAccess, error) {
	admitted := map[string]MemoryAdmittedDependency{}
	for _, entry := range admittedDeclarations {
		admitted[entry.Name] = entry
	}
	external := []MemoryExternalDependency{}
	accesses := []MemoryAccess{}
	for _, declared := range memoryDeclaredDependencies(resources) {
		entry, ok := admitted[declared.Name]
		if !ok {
			return nil, nil, fmt.Errorf("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:%s", declared.Name)
		}
		observed, err := memoryInstalledDependencyVersion(moduleDirectory, declared.Name)
		if err != nil || observed == "" {
			return nil, nil, fmt.Errorf("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:%s", declared.Name)
		}
		if (declared.Version != "" && declared.Version != observed) || (entry.Version != "" && entry.Version != observed) {
			return nil, nil, fmt.Errorf("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:%s", declared.Name)
		}
		external = append(external, MemoryExternalDependency{Name: declared.Name, Version: observed})
		accesses = append(accesses, MemoryAccess{Kind: "installed-dependency", Specifier: declared.Name, Version: observed})
	}
	return external, accesses, nil
}

func memoryDeclaredDependencies(resources []memoryResource) []memoryDeclaredDependency {
	declared := []memoryDeclaredDependency{}
	for _, item := range resources {
		if filepath.Base(item.file.RelativePath) != "go.mod" {
			continue
		}
		declared = append(declared, memoryModuleRequires(item.file.Content)...)
	}
	return declared
}

func memoryModuleRequires(content string) []memoryDeclaredDependency {
	declared := []memoryDeclaredDependency{}
	inBlock := false
	for _, raw := range strings.Split(content, "\n") {
		line := raw
		if index := strings.Index(line, "//"); index >= 0 {
			line = line[:index]
		}
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if inBlock {
			if line == ")" {
				inBlock = false
				continue
			}
			if fields := strings.Fields(line); len(fields) >= 2 {
				declared = append(declared, memoryDeclaredDependency{Name: fields[0], Version: fields[1]})
			}
			continue
		}
		if strings.HasPrefix(line, "require") {
			rest := strings.TrimSpace(strings.TrimPrefix(line, "require"))
			if strings.HasPrefix(rest, "(") {
				inBlock = true
				continue
			}
			if fields := strings.Fields(rest); len(fields) >= 2 {
				declared = append(declared, memoryDeclaredDependency{Name: fields[0], Version: fields[1]})
			}
		}
	}
	return declared
}

func memoryModulePath(content string) string {
	for _, raw := range strings.Split(content, "\n") {
		line := raw
		if index := strings.Index(line, "//"); index >= 0 {
			line = line[:index]
		}
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "module ") {
			return strings.TrimSpace(strings.TrimPrefix(line, "module "))
		}
	}
	return ""
}

func memoryInstalledDependencyVersion(moduleDirectory string, module string) (string, error) {
	command := exec.Command("go", "list", "-m", "-f", "{{.Version}}", module)
	command.Dir = moduleDirectory
	command.Env = memoryGoEnvironment()
	output, err := command.Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(output)), nil
}

func memoryPackageDeclaresCreateScenario(directory string) bool {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return false
	}
	fileSet := token.NewFileSet()
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".go") || strings.HasSuffix(entry.Name(), "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fileSet, filepath.Join(directory, entry.Name()), nil, 0)
		if err != nil {
			continue
		}
		for _, declaration := range file.Decls {
			function, ok := declaration.(*ast.FuncDecl)
			if !ok || function.Recv != nil || function.Name.Name != "CreateScenario" {
				continue
			}
			if function.Type.Params != nil && len(function.Type.Params.List) == 1 {
				return true
			}
		}
	}
	return false
}

func memoryHarnessSource(modulePath string) string {
	return fmt.Sprintf(`package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"

	Composition %q
)

func main() {
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		fail(err)
	}
	var context map[string]any
	if len(data) > 0 {
		if err := json.Unmarshal(data, &context); err != nil {
			fail(err)
		}
	}
	result, err := Composition.CreateScenario(context)
	if err != nil {
		fail(err)
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		fail(err)
	}
	if _, err := os.Stdout.Write(encoded); err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err.Error())
	os.Exit(1)
}
`, modulePath)
}

func memoryBuildHarness(harnessDirectory string) (string, error) {
	temporary, err := os.CreateTemp("", "sda-memory-scenario-bin-*"+memoryExecutableSuffix())
	if err != nil {
		return "", err
	}
	binary := temporary.Name()
	temporary.Close()
	os.Remove(binary)
	command := exec.Command("go", "build", "-o", binary, ".")
	command.Dir = harnessDirectory
	command.Env = memoryGoEnvironment()
	output, err := command.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("MEMORY_MODULE_COMPILATION_FAILED:%s", strings.TrimSpace(string(output)))
	}
	return binary, nil
}

func memoryExecuteHarness(binary string, argument any) (any, error) {
	encoded, err := json.Marshal(argument)
	if err != nil {
		return nil, err
	}
	command := exec.Command(binary)
	command.Stdin = bytes.NewReader(encoded)
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	if err := command.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = err.Error()
		}
		return nil, fmt.Errorf("MEMORY_SCENARIO_EXECUTION_FAILED:%s", message)
	}
	var result any
	if err := json.Unmarshal(stdout.Bytes(), &result); err != nil {
		return nil, fmt.Errorf("MEMORY_SCENARIO_OUTPUT_INVALID:%s", err)
	}
	return result, nil
}

func memoryGoEnvironment() []string {
	environment := append([]string{}, os.Environ()...)
	return append(environment, "GOTOOLCHAIN=local", "GOPROXY=off")
}

func memoryExecutableSuffix() string {
	if runtime.GOOS == "windows" {
		return ".exe"
	}
	return ""
}
