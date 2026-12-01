package contractspec

import (
	"encoding/json"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestGoFrontendSchemasHaveConcretePayloads(t *testing.T) {
	for _, messages := range [][]messageSpec{clientMessageSpecs(), serverMessageSpecs()} {
		schema := websocketSchema("test", messages)
		variants, ok := schema["oneOf"].([]any)
		require.True(t, ok)
		require.Len(t, variants, len(messages))

		for _, rawVariant := range variants {
			variant := rawVariant.(map[string]any)
			properties := variant["properties"].(map[string]any)
			payload := properties["payload"].(map[string]any)
			require.NotEmpty(t, payload["type"])
			if payload["type"] == "object" {
				if _, typedReference := payload["x-typescript-type"]; !typedReference {
					require.Contains(t, payload, "properties")
					require.Equal(t, false, payload["additionalProperties"])
				}
			}
		}
	}
}

func TestGeneratedFrontendTypesAreStrictAndVersioned(t *testing.T) {
	files := goFrontendFiles(DefaultLayout())
	require.Len(t, files, 7)

	for _, file := range files {
		if strings.HasSuffix(file.Path, ".ts") {
			require.NotContains(t, string(file.Content), ": any")
		}
		if strings.HasSuffix(file.Path, ".json") {
			var value map[string]any
			require.NoError(t, json.Unmarshal(file.Content, &value))
			require.Equal(t, frontendContractVersion, value["version"])
		}
	}
}

// TestLayoutFileDrivesGeneratedPaths guards the repository layout file: the
// generator must follow it instead of hard-coding the frontend directory.
func TestLayoutFileDrivesGeneratedPaths(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	require.True(t, ok)
	repositoryRoot := filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", ".."))

	layout, err := LoadLayout(repositoryRoot)
	require.NoError(t, err)
	require.NotEmpty(t, layout.FrontendRoot)
	require.NotEmpty(t, layout.FrontendGenerated)

	files := goFrontendFiles(layout)
	for _, generated := range files {
		require.True(t, strings.HasPrefix(generated.Path, layout.ContractsRoot+"/") || strings.HasPrefix(generated.Path, layout.FrontendRoot+"/"),
			"generated path %q is outside the configured roots", generated.Path)
	}
}
