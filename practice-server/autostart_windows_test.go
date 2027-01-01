package main

import "testing"

// Runs against the real registry under a name of its own and cleans up.
func TestWindowsAutostart(t *testing.T) {
	setting := newAutostart("KGG-Praxis-Test", startCommand(`C:\Prüfung mit Leerzeichen\KGG-Praxis.exe`, map[string]string{"data": `C:\Daten ä\`}))
	t.Cleanup(func() { setting.set(false) })
	for _, on := range []bool{true, false} {
		if err := setting.set(on); err != nil || setting.enabled() != on {
			t.Fatalf("set %v: %v, enabled %v", on, err, setting.enabled())
		}
	}
}
