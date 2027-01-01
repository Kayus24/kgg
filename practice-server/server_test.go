package main

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kgg/practice-server/fakegoogle"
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
	drive, err := openDrive(dir)
	if err != nil {
		t.Fatal(err)
	}
	return &fixture{t, newServer(store, drive, fingerprint, "8787"), "192.168.1.20"}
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
	try(400, "invalid_password", old, "Anna", "", 0)
	for name, password := range map[string]string{"Kurz": "1", "Lang": strings.Repeat("ä", 5000)} {
		f.want(200, "", "POST", "/v1/register", "", object{"joinCode": old, "name": name, "password": password, "avatar": 0})
		f.want(200, "", "POST", "/v1/login", "", object{"name": name, "password": password})
		f.want(401, "login_failed", "POST", "/v1/login", "", object{"name": name, "password": password + "x"})
	}
	try(400, "bad_request", old, "Anna", "passwort-1", avatarCount)
	join := f.want(200, "", "POST", "/v1/admin/join/rotate", admin, nil)
	for _, link := range join["links"].([]any) {
		if f.joinCode() == old || !strings.HasSuffix(link.(string), "&f="+f.server.fingerprint+"&c="+f.joinCode()) {
			t.Fatalf("unexpected join link %v", link)
		}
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
	google := f.connectGoogle()
	google.Files["file9"] = &fakegoogle.File{ID: "file9", Name: "kgg_handy.json", Parent: f.server.drive.config.FolderID, Content: []byte("{}")}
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
	f.server = newServer(restored, f.server.drive, fingerprint, "8787")
	f.want(200, "", "GET", "/v1/me", admin, nil)
	if raw, _ := os.ReadFile(filepath.Join(restored.dir, driveFile)); !strings.Contains(string(raw), fakegoogle.RefreshToken) {
		t.Fatal("Google sign-in missing in the backup")
	}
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
	if !strings.Contains(send("POST", setupAddress, "http://"+setupAddress).Body.String(), "Das Programm läuft") || !f.server.store.state.hasAdmin() {
		t.Fatal("admin not created")
	}
	if !strings.Contains(send("POST", setupAddress, "http://"+setupAddress).Body.String(), "Es gibt schon") {
		t.Fatal("second admin possible")
	}
}

const testClient = `{"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":"test-secret"}}`

func (f *fixture) setup(method, path, contentType string, body []byte) *httptest.ResponseRecorder {
	f.t.Helper()
	request := httptest.NewRequest(method, "http://"+setupAddress+path, bytes.NewReader(body))
	request.Header.Set("Content-Type", contentType)
	if method == "POST" {
		request.Header.Set("Origin", "http://"+setupAddress)
	}
	recorder := httptest.NewRecorder()
	f.server.setupRoutes().ServeHTTP(recorder, request)
	return recorder
}

// connectGoogle walks through the setup page like a browser would.
func (f *fixture) connectGoogle() *fakegoogle.Google {
	f.t.Helper()
	google := fakegoogle.New()
	server := httptest.NewServer(google)
	f.t.Cleanup(server.Close)
	if err := f.server.drive.useTestGoogle(server.URL); err != nil {
		f.t.Fatal(err)
	}
	for _, content := range [][]byte{[]byte(testClient), google.ReaderFile()} {
		var form bytes.Buffer
		writer := multipart.NewWriter(&form)
		part, _ := writer.CreateFormFile("client", "client.json")
		part.Write(content)
		writer.Close()
		if got := f.setup("POST", "/google/client", writer.FormDataContentType(), form.Bytes()); got.Code != 303 {
			f.t.Fatalf("client file: %d %s", got.Code, got.Body)
		}
	}
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	answer, err := browser.Get(f.setup("GET", "/google/start", "", nil).Header().Get("Location"))
	if err != nil {
		f.t.Fatal(err)
	}
	callback := strings.TrimPrefix(answer.Header.Get("Location"), "http://"+setupAddress)
	if got := f.setup("GET", callback, "", nil); got.Code != 303 {
		f.t.Fatalf("sign-in: %d %s", got.Code, got.Body)
	}
	if got := f.setup("GET", callback, "", nil); got.Code == 303 {
		f.t.Fatal("sign-in link works twice")
	}
	return google
}

func TestOnlyApprovedAccountsGetTheDriveKey(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	anna, annaID := f.register("Anna")
	f.want(503, "drive_not_connected", "GET", "/v1/drive", admin, nil)
	f.connectGoogle()

	f.want(401, "not_logged_in", "GET", "/v1/drive", "", nil)
	f.want(403, "not_approved", "GET", "/v1/drive", anna, nil)
	if me := f.want(200, "", "GET", "/v1/me", anna, nil); me["roomId"] != nil {
		t.Fatal("pending account learns the room")
	}
	f.setStatus(admin, annaID, statusApproved)
	answer := f.want(200, "", "GET", "/v1/drive", anna, nil)
	if answer["folderId"] != f.server.drive.config.FolderID || answer["validSeconds"].(float64) < minKeyLifetime.Seconds() {
		t.Fatalf("unexpected answer %v", answer)
	}
	if raw, _ := json.Marshal(answer); strings.Contains(string(raw), fakegoogle.RefreshToken) || strings.Contains(string(raw), "secret") {
		t.Fatal("permanent sign-in leaves the computer")
	}
	if again := f.want(200, "", "GET", "/v1/drive", anna, nil); again["driveKey"] != answer["driveKey"] {
		t.Fatal("key not reused")
	}
	refused := tokenHash(answer["driveKey"].(string))
	renewed := f.want(200, "", "GET", "/v1/drive/"+refused, anna, nil)
	if renewed["driveKey"] == answer["driveKey"] || f.want(200, "", "GET", "/v1/drive/"+refused, anna, nil)["driveKey"] != renewed["driveKey"] {
		t.Fatal("a refused key must be replaced exactly once")
	}
	answer = renewed
	f.server.drive.now = func() time.Time { return time.Now().Add(55 * time.Minute) }
	if later := f.want(200, "", "GET", "/v1/drive", anna, nil); later["driveKey"] == answer["driveKey"] {
		t.Fatal("ending key handed out")
	}
	for _, status := range []string{statusRevoked, statusRejected} {
		f.setStatus(admin, annaID, status)
		f.want(403, "not_approved", "GET", "/v1/drive", anna, nil)
	}
	f.server.drive.config.RefreshToken = "widerrufen"
	f.server.drive.owner = accessKey{}
	f.want(503, "drive_not_connected", "POST", "/v1/drive/upload", admin, object{"device": "tablet"})
}

func TestGoogleSetup(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	drive := f.server.drive
	for _, base := range []string{"https://evil.example", "http://192.168.1.1", "http://127.0.0.1.evil.example"} {
		if drive.useTestGoogle(base) == nil {
			t.Fatalf("%s accepted", base)
		}
	}
	if drive.setFile(context.Background(), []byte(`{"web":{"client_id":"a.apps.googleusercontent.com","client_secret":"x"}}`)) == nil {
		t.Fatal("wrong client type accepted")
	}
	if got := f.setup("GET", driveCallback+"?state=&code=test-code", "", nil); got.Code == 303 {
		t.Fatal("sign-in without a start accepted")
	}
	google := f.connectGoogle()
	folder := drive.config.FolderID
	if target, _ := drive.signInURL(); target == "" || drive.finishSignIn(context.Background(), "fremd", "test-code") == nil {
		t.Fatal("foreign sign-in accepted")
	}
	f.connectGoogleAgain(google)
	if drive.config.FolderID != folder {
		t.Fatal("signing in again must keep the folder")
	}
	reopened, err := openDrive(f.server.store.dir)
	if err != nil || reopened.config != drive.config {
		t.Fatalf("sign-in lost after restart: %v", err)
	}
}

func (f *fixture) connectGoogleAgain(google *fakegoogle.Google) {
	f.t.Helper()
	target, _ := f.server.drive.signInURL()
	recorder := httptest.NewRecorder()
	google.ServeHTTP(recorder, httptest.NewRequest("GET", target, nil))
	if got := f.setup("GET", strings.TrimPrefix(recorder.Header().Get("Location"), "http://"+setupAddress), "", nil); got.Code != 303 {
		f.t.Fatalf("sign-in: %d %s", got.Code, got.Body)
	}
}

func TestExerciseBackupIsOutOfReachForPhones(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	target, day := t.TempDir(), time.Date(2026, 12, 30, 8, 0, 0, 0, time.UTC)
	saved := filepath.Join(target, "2026-12-30", exerciseBackup)
	run := func() error {
		if err := f.server.store.backup(target, day); err != nil {
			t.Fatal(err)
		}
		return f.server.drive.backup(context.Background(), target, day)
	}
	if err := run(); err != nil {
		t.Fatalf("not connected yet: %v", err)
	}
	google := f.connectGoogle()
	add := func(id, name string) {
		google.Files[id] = &fakegoogle.File{ID: id, Name: name, Parent: f.server.drive.config.FolderID, Content: []byte(id)}
	}
	add("a", "kgg_tablet-a.json")
	add("b", "../state.json")
	google.Order("a", "b")
	good := f.server.drive.api
	f.server.drive.api = "http://127.0.0.1:1"
	if run() == nil {
		t.Fatal("failed backup looks complete")
	}
	if _, err := os.Stat(saved); err == nil {
		t.Fatal("incomplete backup kept")
	}
	f.server.drive.api = good
	if err := run(); err != nil {
		t.Fatal(err)
	}
	files, _ := os.ReadDir(saved)
	raw, _ := os.ReadFile(filepath.Join(saved, "kgg_tablet-a.json"))
	if len(files) != 1 || string(raw) != "a" {
		t.Fatalf("unexpected backup %v %q", files, raw)
	}
}

func TestPhonesCanOnlyWriteTheirOwnFile(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	google := f.connectGoogle()
	anna, annaID := f.register("Anna")
	f.want(403, "not_approved", "POST", "/v1/drive/upload", anna, object{"device": "handy"})
	f.setStatus(admin, annaID, statusApproved)
	for _, device := range []string{"", "../x", "a/b", strings.Repeat("a", 97)} {
		f.want(400, "bad_request", "POST", "/v1/drive/upload", anna, object{"device": device})
	}
	upload := func(token, content string) {
		slot := f.want(200, "", "POST", "/v1/drive/upload", token, object{"device": "handy"})["uploadUrl"].(string)
		for _, want := range []int{200, 404} { // Each address takes one upload.
			if status, _, err := f.server.drive.send(context.Background(), "", "PUT", slot, []byte(content)); err != nil || status != want {
				t.Fatalf("upload: %d %v", status, err)
			}
		}
	}
	upload(anna, "anna")
	upload(admin, "kayus") // The same device name must not reach the file of another account.
	upload(anna, "anna 2")
	contents := map[string]string{}
	for _, file := range google.Files {
		if file.Parent != "" {
			contents[file.Name] = string(file.Content)
		}
	}
	if len(contents) != 2 || contents["kgg_"+annaID+".handy.json"] != "anna 2" {
		t.Fatalf("unexpected files %v", contents)
	}
	if message := f.setup("POST", "/google/check", "", nil).Body.String(); !strings.Contains(message, "Alles in Ordnung") {
		t.Fatal(message)
	}
	google.LetReaderWrite = true
	if message := f.setup("POST", "/google/check", "", nil).Body.String(); !strings.Contains(message, "Die Sperre greift nicht") {
		t.Fatal(message)
	}
	for name := range google.Files {
		if strings.Contains(google.Files[name].Name, "pruefung") {
			t.Fatal("test file left behind")
		}
	}
}

func TestDeletingForEveryoneNeedsPermission(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	admin := f.adminToken()
	anna, annaID := f.register("Anna")
	f.setStatus(admin, annaID, statusApproved)
	right := "/v1/admin/accounts/" + annaID + "/delete-right"
	deleters := func() int { return len(f.want(200, "", "GET", "/v1/me", anna, nil)["deleters"].([]any)) }
	if deleters() != 1 {
		t.Fatal("only the admin may delete at first")
	}
	f.want(403, "admin_only", "POST", right, anna, object{"allowed": true})
	f.want(200, "", "POST", right, admin, object{"allowed": true})
	if deleters() != 2 {
		t.Fatal("permission not effective")
	}
	f.want(200, "", "POST", right, admin, object{"allowed": false})
	if deleters() != 1 {
		t.Fatal("permission not withdrawn")
	}
}
