package main

import (
	"errors"
	"os/exec"
	"strings"
	"syscall"
	"unsafe"
)

const runPath = `Software\Microsoft\Windows\CurrentVersion\Run`

type windowsAutostart struct{ name, command string }

func newAutostart(name, command string) autostart { return windowsAutostart{name, command} }

// An entry of a moved or older copy does not count, so the page offers to switch it on again.
func (a windowsAutostart) enabled() bool { return strings.EqualFold(a.entry(), a.command) }

func (a windowsAutostart) entry() string {
	path, err := syscall.UTF16PtrFromString(runPath)
	if err != nil {
		return ""
	}
	name, err := syscall.UTF16PtrFromString(a.name)
	if err != nil {
		return ""
	}
	var key syscall.Handle
	if syscall.RegOpenKeyEx(syscall.HKEY_CURRENT_USER, path, 0, syscall.KEY_QUERY_VALUE, &key) != nil {
		return ""
	}
	defer syscall.RegCloseKey(key)
	var text [4096]uint16
	size := uint32(unsafe.Sizeof(text))
	if syscall.RegQueryValueEx(key, name, nil, nil, (*byte)(unsafe.Pointer(&text[0])), &size) != nil {
		return ""
	}
	return syscall.UTF16ToString(text[:])
}

func (a windowsAutostart) set(on bool) error {
	args := []string{"delete", `HKCU\` + runPath, "/v", a.name, "/f"}
	if on {
		args = []string{"add", `HKCU\` + runPath, "/v", a.name, "/t", "REG_SZ", "/d", a.command, "/f"}
	}
	command := exec.Command("reg.exe", args...)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := command.Run(); err != nil || a.enabled() != on {
		return errors.New("Windows hat die Einstellung nicht übernommen.")
	}
	return nil
}
