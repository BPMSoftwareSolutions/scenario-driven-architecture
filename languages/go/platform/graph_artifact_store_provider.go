package platform

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

func StoreArtifact(configuration map[string]any, input any, context map[string]any) (any, error) {
	return StoreArtifactWithBinding(configuration, input, context, "", nil)
}

func StoreArtifactWithBinding(configuration map[string]any, input any, context map[string]any, bindingURL string, testArtifactContext any) (any, error) {
	content, ok := artifactValueAtPath(input, configuration["contentPath"]).(string)
	if !ok {
		return nil, fmt.Errorf("ARTIFACT_CONTENT_MISSING")
	}
	encoding := textValue(configuration["encoding"])
	if encoding == "" {
		encoding = "utf-8"
	}
	contentBytes, err := encodeArtifactContent(content, encoding)
	if err != nil {
		return nil, err
	}
	byteDigest := sha256.Sum256(contentBytes)
	contentByteHex := hex.EncodeToString(byteDigest[:])
	if testArtifactContext == nil && context != nil {
		testArtifactContext = context["testArtifactContext"]
	}
	var projectedRoot string
	if testArtifactContext == nil {
		projectedRoot = filepath.Dir(artifactFilePath(bindingURL))
	} else {
		projectedRoot, err = resolveTestArtifactRoot(testArtifactContext)
		if err != nil {
			return nil, err
		}
	}
	var dynamicDirectory any
	if configuration["directoryPath"] != nil {
		dynamicDirectory = artifactValueAtPath(input, configuration["directoryPath"])
	}
	declaredDirectory := dynamicDirectory
	if configuration["directory"] != nil {
		declaredDirectory = configuration["directory"]
	}
	directoryText, ok := declaredDirectory.(string)
	if !ok || directoryText == "" || artifactPathIsAbsolute(directoryText) {
		return nil, fmt.Errorf("ARTIFACT_DIRECTORY_INVALID")
	}
	separator := string(os.PathSeparator)
	directory := projectedRoot + separator + directoryText
	if !strings.HasPrefix(directory+separator, projectedRoot+separator) {
		return nil, fmt.Errorf("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.")
	}
	segments := []string{}
	for _, segment := range strings.Split(strings.ReplaceAll(directoryText, "\\", "/"), "/") {
		if segment != "" {
			segments = append(segments, segment)
		}
	}
	for _, segment := range segments {
		if segment == "." || segment == ".." {
			return nil, fmt.Errorf("ARTIFACT_DIRECTORY_INVALID")
		}
	}
	if artifactSymbolicLink(directory) {
		return nil, fmt.Errorf("ARTIFACT_DIRECTORY_SYMLINK_REJECTED")
	}
	cursor := projectedRoot
	for _, segment := range segments {
		cursor = filepath.Join(cursor, segment)
		if artifactSymbolicLink(cursor) {
			return nil, fmt.Errorf("ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED")
		}
	}
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return nil, err
	}
	var dynamicName any
	if configuration["logicalNamePath"] != nil {
		dynamicName = artifactValueAtPath(input, configuration["logicalNamePath"])
	}
	var logicalName any
	if configuration["logicalNameFromContentSha256"] == true {
		logicalName = contentByteHex + textValue(configuration["logicalNameSuffix"])
	} else if configuration["logicalName"] != nil {
		logicalName = configuration["logicalName"]
	} else if name, isText := dynamicName.(string); isText {
		logicalName = name + textValue(configuration["logicalNameSuffix"])
	}
	name, ok := logicalName.(string)
	if !ok || name == "" || name != filepath.Base(name) {
		return nil, fmt.Errorf("ARTIFACT_LOGICAL_NAME_INVALID")
	}
	destination := filepath.Join(directory, name)
	if artifactSymbolicLink(destination) {
		return nil, fmt.Errorf("ARTIFACT_DESTINATION_SYMBOLIC_LINK_REJECTED")
	}
	if configuration["existingDestinationPolicy"] == "reject" {
		if _, err := os.Lstat(destination); err == nil {
			return nil, fmt.Errorf("ARTIFACT_DESTINATION_EXISTS")
		}
	}
	temporary, err := os.CreateTemp(directory, name+".*.tmp")
	if err != nil {
		return nil, err
	}
	temporaryPath := temporary.Name()
	if _, err := temporary.Write(contentBytes); err != nil {
		temporary.Close()
		os.Remove(temporaryPath)
		return nil, err
	}
	if err := temporary.Close(); err != nil {
		os.Remove(temporaryPath)
		return nil, err
	}
	if err := os.Rename(temporaryPath, destination); err != nil {
		os.Remove(temporaryPath)
		return nil, err
	}
	clone, err := cloneArtifactValue(input)
	if err != nil {
		return nil, err
	}
	target := objectValue(artifactValueAtPath(clone, configuration["targetPath"]))
	if target == nil {
		return nil, fmt.Errorf("ARTIFACT_REFERENCE_TARGET_MISSING")
	}
	contentDigest := sha256.Sum256([]byte(content))
	target["path"] = destination
	target["sha256"] = hex.EncodeToString(contentDigest[:])
	target["byteSha256"] = "sha256:" + contentByteHex
	target["byteLength"] = len(contentBytes)
	if context != nil {
		target["rootExecutionId"] = context["rootExecutionId"]
	} else {
		target["rootExecutionId"] = nil
	}
	return clone, nil
}

func artifactValueAtPath(value any, declaredPath any) any {
	text, ok := declaredPath.(string)
	if !ok || text == "" {
		return nil
	}
	return graphValueAtPath(value, text)
}

func artifactFilePath(reference string) string {
	parsed, err := url.Parse(reference)
	if err == nil && parsed.Scheme == "file" {
		return parsed.Path
	}
	return reference
}

func artifactPathIsAbsolute(value string) bool {
	return filepath.IsAbs(value) || strings.HasPrefix(value, "/") || strings.HasPrefix(value, "\\")
}

func artifactSymbolicLink(value string) bool {
	info, err := os.Lstat(value)
	if err != nil {
		return false
	}
	return info.Mode()&os.ModeSymlink != 0
}

func encodeArtifactContent(content string, encoding string) ([]byte, error) {
	switch encoding {
	case "utf-8", "utf8":
		return []byte(content), nil
	case "base64":
		return base64.StdEncoding.DecodeString(content)
	case "hex":
		return hex.DecodeString(content)
	default:
		return nil, fmt.Errorf("ARTIFACT_CONTENT_ENCODING_INVALID: %s", encoding)
	}
}

func cloneArtifactValue(value any) (any, error) {
	encoded, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	var clone any
	if err := json.Unmarshal(encoded, &clone); err != nil {
		return nil, err
	}
	return clone, nil
}

func resolveTestArtifactRoot(testArtifactContext any) (string, error) {
	object, ok := testArtifactContext.(map[string]any)
	if !ok || object["testExecution"] != true {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_CONTEXT_INVALID")
	}
	root, rootPresent := object["testArtifactRoot"].(string)
	markerValue, markerPresent := object["testArtifactRootMarker"].(string)
	if !rootPresent || !markerPresent || !filepath.IsAbs(root) {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_INVALID")
	}
	info, err := os.Lstat(root)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_INVALID")
	}
	markerPath := filepath.Join(root, ".sda-test-artifact-root.json")
	markerInfo, err := os.Lstat(markerPath)
	if err != nil || !markerInfo.Mode().IsRegular() || markerInfo.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_NOT_OWNED")
	}
	markerBytes, err := os.ReadFile(markerPath)
	if err != nil {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_NOT_OWNED")
	}
	var marker map[string]any
	if err := json.Unmarshal(markerBytes, &marker); err != nil {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_NOT_OWNED")
	}
	if marker["marker"] != markerValue || marker["root"] != root {
		return "", fmt.Errorf("TEST_ARTIFACT_ROOT_NOT_OWNED")
	}
	return filepath.EvalSymlinks(root)
}
