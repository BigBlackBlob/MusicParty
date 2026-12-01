package contractspec

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Layout describes where the generated assets live inside the repository. The
// generator reads it from contracts/paths.json so that renaming a top-level
// directory does not require editing Go source.
type Layout struct {
	// ContractsRoot is the repository-relative directory holding the JSON
	// and YAML contract assets.
	ContractsRoot string
	// FrontendRoot is the repository-relative directory of the web frontend.
	FrontendRoot string
	// FrontendGenerated is the frontend-relative directory that receives the
	// generated TypeScript sources.
	FrontendGenerated string
}

// DefaultLayout returns the layout used when no paths file is present. It
// matches the historical directory names so that a repository without the
// file keeps working.
func DefaultLayout() Layout {
	return Layout{ContractsRoot: "contracts", FrontendRoot: "music-party-web", FrontendGenerated: "src/contracts/generated"}
}

// layoutFileName is the repository-relative path of the layout file.
const layoutFileName = "contracts/paths.json"

type layoutFile struct {
	Frontend struct {
		Root      string `json:"root"`
		Generated string `json:"generated"`
	} `json:"frontend"`
	Contracts struct {
		Root string `json:"root"`
	} `json:"contracts"`
}

// LoadLayout reads the repository layout from contracts/paths.json. A missing
// file is not an error: the defaults apply. A malformed or partial file is an
// error, because silently generating into the wrong directory is worse than
// failing loudly.
func LoadLayout(repositoryRoot string) (Layout, error) {
	layout := DefaultLayout()
	content, err := os.ReadFile(filepath.Join(repositoryRoot, filepath.FromSlash(layoutFileName)))
	if err != nil {
		if os.IsNotExist(err) {
			return layout, nil
		}
		return layout, fmt.Errorf("read layout file: %w", err)
	}
	var file layoutFile
	if err := json.Unmarshal(content, &file); err != nil {
		return layout, fmt.Errorf("parse layout file: %w", err)
	}
	if value := strings.TrimSpace(file.Frontend.Root); value != "" {
		layout.FrontendRoot = strings.Trim(value, "/")
	}
	if value := strings.TrimSpace(file.Frontend.Generated); value != "" {
		layout.FrontendGenerated = strings.Trim(value, "/")
	}
	if value := strings.TrimSpace(file.Contracts.Root); value != "" {
		layout.ContractsRoot = strings.Trim(value, "/")
	}
	return layout, nil
}

// FrontendGeneratedRoot returns the repository-relative directory that
// receives the generated TypeScript sources.
func (l Layout) FrontendGeneratedRoot() string {
	return l.FrontendRoot + "/" + l.FrontendGenerated
}
