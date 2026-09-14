package main

import (
	"encoding/json"
	"io"
	"os"

	"github.com/openai/scenario-driven-architecture/languages/go/platform"
)

// mechanic-vector-host answers one mechanic vector per process over stdio. It
// reads {expression, scope}, evaluates with scope.input and scope.root, and
// writes {"value": ...} or {"refused": "<code>"}.
func main() {
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		emit(map[string]any{"refused": "INPUT_UNREADABLE"})
		return
	}
	document, err := platform.DecodeJSON(data)
	if err != nil {
		emit(map[string]any{"refused": "INPUT_INVALID"})
		return
	}
	expression := platform.DecodedField(document, "expression")
	scope := platform.DecodedField(document, "scope")
	input := platform.DecodedField(scope, "input")
	root := platform.DecodedField(scope, "root")
	value, err := platform.TransformDecoded(expression, input, root)
	if err != nil {
		code := "TRANSFORMATION_REFUSED"
		if refusal, ok := err.(*platform.Refusal); ok {
			code = refusal.Code
		}
		emit(map[string]any{"refused": code})
		return
	}
	emit(map[string]any{"value": value})
}

func emit(payload map[string]any) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		os.Stdout.WriteString("{\"refused\":\"OUTPUT_UNENCODABLE\"}")
		return
	}
	os.Stdout.Write(encoded)
}
