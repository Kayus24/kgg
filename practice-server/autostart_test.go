package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeAutostart struct{ on bool }

func (f *fakeAutostart) enabled() bool     { return f.on }
func (f *fakeAutostart) set(on bool) error { f.on = on; return nil }

func TestAutostart(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	setting := &fakeAutostart{}
	f.server.autostart = setting
	post := func(origin, on string) int {
		request := httptest.NewRequest("POST", "http://"+setupAddress+"/autostart", strings.NewReader("on="+on))
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		request.Header.Set("Origin", origin)
		recorder := httptest.NewRecorder()
		f.server.setupRoutes().ServeHTTP(recorder, request)
		return recorder.Code
	}
	if code := post("https://example.com", "1"); code != http.StatusForbidden || setting.on {
		t.Fatalf("a foreign website changed the setting: %d", code)
	}
	if code := post("http://"+setupAddress, "1"); code != http.StatusSeeOther || !setting.on {
		t.Fatalf("switching on failed: %d", code)
	}
	if code := post("http://"+setupAddress, "0"); code != http.StatusSeeOther || setting.on {
		t.Fatalf("switching off failed: %d", code)
	}
}

func TestStartCommand(t *testing.T) {
	t.Parallel()
	if got := startCommand(`C:\Eigene Programme\KGG-Praxis.exe`, map[string]string{"listen": ":9000", "reset-admin": "true"}); got != `"C:\Eigene Programme\KGG-Praxis.exe" -listen ":9000"` {
		t.Fatal(got)
	}
	if got := quoted(`D:\`); got != `"D:\\"` {
		t.Fatal(got)
	}
}
