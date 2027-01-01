package main

import (
	"os"
	"path/filepath"
	"strings"
)

// autostart starts the program when this user signs in to Windows. It is nil elsewhere.
type autostart interface {
	enabled() bool
	set(on bool) error
}

// startCommand repeats the folders and address of this run, so the next start uses the same data.
func startCommand(program string, folders map[string]string) string {
	command := quoted(program)
	for _, name := range []string{"data", "backup", "listen"} {
		if value := folders[name]; value != "" {
			if name != "listen" {
				if full, err := filepath.Abs(value); err == nil {
					value = full
				}
			}
			command += " -" + name + " " + quoted(value)
		}
	}
	return command
}

// A backslash right before the closing quote would escape it.
func quoted(value string) string {
	if strings.HasSuffix(value, `\`) {
		value += `\`
	}
	return `"` + value + `"`
}

func thisProgram() string {
	path, err := os.Executable()
	if err != nil {
		return ""
	}
	return path
}
