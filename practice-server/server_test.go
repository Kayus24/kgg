package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	passwordRounds = 10
	os.Exit(m.Run())
}

type fixture struct {
	t      *testing.T
	server *Server
	ip     string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	dir := t.TempDir()
	store, err := openStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, fingerprint, err := loadCertificate(dir)
	if err != nil {
		t.Fatal(err)
	}
	return &fixture{t, newServer(store, fingerprint), "192.168.1.20"}
}

func (f *fixture) send(method, path, token string, body any) (int, object) {
	f.t.Helper()
	raw, isRaw := body.([]byte)
	if !isRaw && body != nil {
		raw, _ = json.Marshal(body)
	}
	request := httptest.NewRequest(method, path, bytes.NewReader(raw))
	request.RemoteAddr = f.ip + ":5000"
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	recorder := httptest.NewRecorder()
	f.server.routes().ServeHTTP(recorder, request)
	result := object{}
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		f.t.Fatalf("%s %s: %v", method, path, err)
	}
	return recorder.Code, result
}

func (f *fixture) want(status int, code, method, path, token string, body any) object {
	f.t.Helper()
	got, result := f.send(method, path, token, body)
	if got != status || (code != "" && result["error"] != code) {
		f.t.Fatalf("%s %s: got %d %v, want %d %s", method, path, got, result, status, code)
	}
	return result
}

func (f *fixture) joinCode() string { return f.server.store.state.JoinCode }

func (f *fixture) register(name string) (token, id string) {
	f.t.Helper()
	result := f.want(200, "", "POST", "/v1/register", "", object{"joinCode": f.joinCode(), "name": name, "password": "passwort-1", "avatar": 3})
	return result["token"].(string), result["account"].(object)["id"].(string)
}

func (f *fixture) adminToken() string {
	f.t.Helper()
	if problem := f.server.createAdmin("Kayus", "verwaltung-1", "verwaltung-1"); problem != "" {
		f.t.Fatal(problem)
	}
	return f.want(200, "", "POST", "/v1/login", "", object{"name": "kayus", "password": "verwaltung-1"})["token"].(string)
}

func (f *fixture) setStatus(admin, id, status string) {
	f.t.Helper()
	f.want(200, "", "POST", "/v1/admin/accounts/"+id+"/status", admin, object{"status": status})
}

func (f *fixture) doc(device string) object {
	raw := fmt.Sprintf(`{"kind":"kgg_cross_data_safe_sync","version":2,"schema":"exercise-bank-packages-v2","scopes":["exerciseBank"],
"appVersion":"v156","exportedAt":"2026-12-30T12:00:00.000Z","roomId":%[2]q,
"privacy":{"patients":false,"secrets":false,"debugPayloads":false,"rawData":false},
"origin":{"deviceId":%[1]q,"therapistId":%[1]q,"displayName":"Erfunden","roomId":%[2]q},
"exerciseBank":[{"id":"ex1","name":"Beinpresse <90°>","aliases":"","sets":3,"unit":"Wdh.","weightUnit":"kg","shared":true,
"updatedAt":"2026-12-30T12:00:00.000Z","syncRevision":{"counter":4,"deviceId":%[1]q},
"media":[{"id":"m1","type":"image","mime":"image/png","width":1,"height":1}],
"progressionVariants":[{"id":"s1","name":"Einbeinig","order":1}]}],
"packages":[],"tombstones":{"exerciseBank":[{"id":"alt","deleted":true,"updatedAt":"2026-12-30T12:00:00.000Z"}]},
"mediaBlobs":[{"id":"m1","mime":"image/png","sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","base64":"YWJj"}]}`,
		device, f.server.store.state.RoomID)
	doc := object{}
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		f.t.Fatal(err)
	}
	return doc
}

func TestApprovalGuardsSharedExercises(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	anna, annaID := f.register("Anna")
	ben, benID := f.register("Ben")

	blocked := func(token string) {
		t.Helper()
		f.want(403, "not_approved", "GET", "/v1/sync", token, nil)
		f.want(403, "not_approved", "GET", "/v1/sync/tablet-a", token, nil)
		f.want(403, "not_approved", "PUT", "/v1/sync", token, f.doc("tablet-x"))
	}
	blocked(anna)
	f.want(401, "not_logged_in", "GET", "/v1/sync", "", nil)
	f.want(401, "not_logged_in", "GET", "/v1/sync", "falsch", nil)
	if me := f.want(200, "", "GET", "/v1/me", anna, nil); me["roomId"] != nil {
		t.Fatal("pending account learns the room")
	}

	f.setStatus(admin, annaID, statusApproved)
	f.want(200, "", "PUT", "/v1/sync", anna, f.doc("tablet-a"))
	blocked(ben)
	f.setStatus(admin, benID, statusApproved)
	list := f.want(200, "", "GET", "/v1/sync", ben, nil)["documents"].([]any)
	if len(list) != 1 || list[0].(object)["name"] != "Anna" {
		t.Fatalf("unexpected list %v", list)
	}
	shared := f.want(200, "", "GET", "/v1/sync/tablet-a", ben, nil)
	if shared["origin"].(object)["displayName"] != "Anna" || shared["exerciseBank"].([]any)[0].(object)["name"] != "Beinpresse <90°>" {
		t.Fatalf("unexpected document %v", shared)
	}
	f.want(409, "device_taken", "PUT", "/v1/sync", ben, f.doc("tablet-a"))
	f.want(404, "not_found", "GET", "/v1/sync/fremd", ben, nil)

	f.setStatus(admin, annaID, statusRevoked)
	blocked(anna)
	f.want(404, "not_found", "GET", "/v1/sync/tablet-a", ben, nil)
	f.setStatus(admin, benID, statusRejected)
	blocked(ben)
}

func TestOnlyAdminManages(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	anna, annaID := f.register("Anna")
	f.setStatus(admin, annaID, statusApproved)
	for _, route := range [][2]string{
		{"GET", "/v1/admin/accounts"}, {"POST", "/v1/admin/accounts/" + annaID + "/status"}, {"POST", "/v1/admin/accounts/" + annaID + "/password"},
		{"DELETE", "/v1/admin/accounts/" + annaID}, {"GET", "/v1/admin/join"}, {"POST", "/v1/admin/join/rotate"},
	} {
		f.want(403, "admin_only", route[0], route[1], anna, object{})
		f.want(401, "not_logged_in", route[0], route[1], "", object{})
	}
	listed, _ := json.Marshal(f.want(200, "", "GET", "/v1/admin/accounts", admin, nil))
	if strings.Contains(string(listed), "salt") || strings.Contains(string(listed), "tokenHash") {
		t.Fatal("secrets in account list")
	}
	adminID := f.server.store.state.byName("Kayus").ID
	f.want(409, "admin_protected", "POST", "/v1/admin/accounts/"+adminID+"/status", admin, object{"status": statusRevoked})
	f.want(409, "admin_protected", "DELETE", "/v1/admin/accounts/"+adminID, admin, nil)
	f.want(400, "bad_request", "POST", "/v1/admin/accounts/"+annaID+"/status", admin, object{"status": "admin"})
	f.want(200, "", "DELETE", "/v1/admin/accounts/"+annaID, admin, nil)
	f.want(401, "not_logged_in", "GET", "/v1/me", anna, nil)
}

func TestRegistration(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	f.register("Jörg  Müller")
	old := f.joinCode()
	try := func(status int, code, join, name, password string, avatar int) {
		t.Helper()
		f.want(status, code, "POST", "/v1/register", "", object{"joinCode": join, "name": name, "password": password, "avatar": avatar})
	}
	try(409, "name_taken", old, "jörg müller", "passwort-1", 0)
	try(400, "invalid_name", old, "A", "passwort-1", 0)
	try(400, "invalid_name", old, "An\u202ena", "passwort-1", 0)
	try(400, "invalid_password", old, "Anna", "kurz", 0)
	try(400, "bad_request", old, "Anna", "passwort-1", avatarCount)
	join := f.want(200, "", "POST", "/v1/admin/join/rotate", admin, nil)
	if join["joinCode"] == old || len(join["fingerprint"].(string)) != 64 {
		t.Fatalf("unexpected join info %v", join)
	}
	try(403, "invalid_join_code", old, "Anna", "passwort-1", 0)
	f.want(200, "", "POST", "/v1/login", "", object{"name": "Jörg Müller", "password": "passwort-1"})
	for i := 0; i < 10; i++ {
		f.send("POST", "/v1/register", "", object{"joinCode": "falsch", "name": "Anna", "password": "passwort-1"})
	}
	try(429, "try_later", f.joinCode(), "Anna", "passwort-1", 0)
}

func TestPasswords(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	anna, annaID := f.register("Anna")
	raw, _ := os.ReadFile(filepath.Join(f.server.store.dir, stateFile))
	if strings.Contains(string(raw), "passwort-1") || strings.Contains(string(raw), anna) {
		t.Fatal("password or token stored in clear text")
	}
	f.want(200, "", "POST", "/v1/admin/accounts/"+annaID+"/password", admin, object{"password": "neues-wort"})
	f.want(401, "not_logged_in", "GET", "/v1/me", anna, nil)
	f.want(401, "login_failed", "POST", "/v1/login", "", object{"name": "Anna", "password": "passwort-1"})
	anna = f.want(200, "", "POST", "/v1/login", "", object{"name": "Anna", "password": "neues-wort"})["token"].(string)
	f.want(401, "login_failed", "POST", "/v1/me/password", anna, object{"old": "falsch", "new": "drittes-wort"})
	next := f.want(200, "", "POST", "/v1/me/password", anna, object{"old": "neues-wort", "new": "drittes-wort"})["token"].(string)
	f.want(401, "not_logged_in", "GET", "/v1/me", anna, nil)
	f.want(200, "", "POST", "/v1/logout", next, nil)
	f.want(401, "not_logged_in", "GET", "/v1/me", next, nil)

	for i := 0; i < 5; i++ {
		f.want(401, "login_failed", "POST", "/v1/login", "", object{"name": "Anna", "password": "geraten"})
	}
	f.want(429, "try_later", "POST", "/v1/login", "", object{"name": "Anna", "password": "drittes-wort"})
	f.server.now = func() time.Time { return time.Now().Add(16 * time.Minute) }
	token := f.want(200, "", "POST", "/v1/login", "", object{"name": "Anna", "password": "drittes-wort"})["token"].(string)
	f.server.now = func() time.Time { return time.Now().Add(sessionLifetime + time.Hour) }
	f.want(401, "not_logged_in", "GET", "/v1/me", token, nil)
}

func TestSyncDocumentContract(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	f.want(200, "", "PUT", "/v1/sync", admin, f.doc("handy"))
	exercise := func(d object) object { return d["exerciseBank"].([]any)[0].(object) }
	for name, change := range map[string]func(object){
		"patient field":    func(d object) { exercise(d)["patientName"] = "Erika" },
		"patients at root": func(d object) { d["patients"] = []any{} },
		"privacy flag":     func(d object) { d["privacy"].(object)["patients"] = true },
		"packages":         func(d object) { d["packages"] = []any{object{"name": "x"}} },
		"foreign room":     func(d object) { d["roomId"] = "anderer-raum" },
		"path as device":   func(d object) { d["origin"].(object)["deviceId"] = "../state" },
		"secret in video":  func(d object) { exercise(d)["videoUrl"] = "https://x.de/v?token=1" },
		"script video":     func(d object) { exercise(d)["videoUrl"] = "javascript:alert(1)" },
		"nested value":     func(d object) { exercise(d)["name"] = object{"a": 1} },
		"wrong digest":     func(d object) { d["mediaBlobs"].([]any)[0].(object)["base64"] = "YWJk" },
		"missing image":    func(d object) { delete(d, "mediaBlobs") },
		"duplicate id": func(d object) {
			d["exerciseBank"] = append(d["exerciseBank"].([]any), object{"id": "ex1", "name": "B"})
		},
	} {
		doc := f.doc("handy")
		change(doc)
		if status, result := f.send("PUT", "/v1/sync", admin, doc); status != 422 {
			t.Errorf("%s: got %d %v", name, status, result)
		}
	}
	for _, raw := range []string{"", "null", "[]", "{}", `{"kind":`} {
		f.want(422, "invalid_payload", "PUT", "/v1/sync", admin, []byte(raw))
	}
	f.want(413, "too_large", "PUT", "/v1/sync", admin, bytes.Repeat([]byte(" "), maxDocBytes+1))
	for i := 0; i < maxDevices+2; i++ {
		f.want(200, "", "PUT", "/v1/sync", admin, f.doc(fmt.Sprintf("geraet-%d", i)))
	}
	files, _ := os.ReadDir(filepath.Join(f.server.store.dir, docsDir))
	if len(files) != maxDevices {
		t.Fatalf("%d documents kept, want %d", len(files), maxDevices)
	}
}

func TestOnlyLocalNetwork(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	for ip, status := range map[string]int{"192.168.0.9": 200, "10.1.2.3": 200, "127.0.0.1": 200, "8.8.8.8": 403, "172.32.0.1": 403} {
		f.ip = ip
		if got, _ := f.send("GET", "/v1/info", "", nil); got != status {
			t.Errorf("%s: got %d, want %d", ip, got, status)
		}
	}
}

func TestBackupRestoresEverything(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	f.want(200, "", "PUT", "/v1/sync", admin, f.doc("handy"))
	target := filepath.Join(t.TempDir(), "sicherung")
	start := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	for day := 0; day < keepBackups+3; day++ {
		if err := f.server.store.backup(target, start.AddDate(0, 0, day)); err != nil {
			t.Fatal(err)
		}
	}
	entries, _ := os.ReadDir(target)
	if len(entries) != keepBackups || entries[0].Name() != "2026-12-04" {
		t.Fatalf("unexpected backups %v", entries)
	}
	restored, err := openStore(filepath.Join(target, entries[0].Name()))
	if err != nil {
		t.Fatal(err)
	}
	_, fingerprint, err := loadCertificate(restored.dir)
	if err != nil || fingerprint != f.server.fingerprint {
		t.Fatalf("fingerprint changed: %v", err)
	}
	f.server = newServer(restored, fingerprint)
	f.want(200, "", "GET", "/v1/sync/handy", admin, nil)
}

func TestDamagedStateIsNeverReplaced(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	path := filepath.Join(f.server.store.dir, stateFile)
	os.WriteFile(path, []byte("{kaputt"), 0o600)
	if _, err := openStore(f.server.store.dir); err == nil {
		t.Fatal("damaged state accepted")
	}
	if raw, _ := os.ReadFile(path); string(raw) != "{kaputt" {
		t.Fatal("damaged state overwritten")
	}
	os.Remove(path)
	if _, err := openStore(f.server.store.dir); err == nil {
		t.Fatal("lost state silently replaced")
	}
}

func TestSetupPage(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	send := func(method, host, origin string) *httptest.ResponseRecorder {
		form := url.Values{"name": {"Kayus"}, "password": {"verwaltung-1"}, "repeat": {"verwaltung-1"}}
		request := httptest.NewRequest(method, "/", strings.NewReader(form.Encode()))
		request.Host = host
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if origin != "" {
			request.Header.Set("Origin", origin)
		}
		recorder := httptest.NewRecorder()
		f.server.setupRoutes().ServeHTTP(recorder, request)
		return recorder
	}
	if send("GET", "evil.example", "").Code != http.StatusForbidden || send("POST", setupAddress, "http://evil.example").Code != http.StatusForbidden || send("POST", setupAddress, "").Code != http.StatusForbidden {
		t.Fatal("foreign website can reach setup")
	}
	if !strings.Contains(send("GET", setupAddress, "").Body.String(), "<form") {
		t.Fatal("form missing")
	}
	if !strings.Contains(send("POST", setupAddress, "http://"+setupAddress).Body.String(), "eingerichtet") || !f.server.store.state.hasAdmin() {
		t.Fatal("admin not created")
	}
	if !strings.Contains(send("POST", setupAddress, "http://"+setupAddress).Body.String(), "Es gibt schon") {
		t.Fatal("second admin possible")
	}
}
