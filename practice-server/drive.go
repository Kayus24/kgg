package main

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Exercises live in Kayus' Google Drive. The phones talk to Drive themselves;
// this program only keeps the Google sign-in. Approved accounts get a key that can
// only read this one folder and ends after about an hour, and for each upload one
// address that only takes the content of their own file. The scope drive.file limits
// the sign-in itself to files this program created, so other Drive files stay closed.
const (
	driveFile      = "google.json"
	driveScope     = "https://www.googleapis.com/auth/drive.file"
	readerScope    = "https://www.googleapis.com/auth/drive.readonly" // Sees only what is shared with the service account.
	driveFolder    = "KGG Praxis-Übungen"
	driveCallback  = "/google/callback"
	exerciseBackup = "uebungen"
	minKeyLifetime = 10 * time.Minute
	maxDocBytes    = 8_000_000
	maxDevices     = 20 // per account
)

var (
	errDriveMissing = &apiError{503, "drive_not_connected"}
	errDriveOffline = &apiError{503, "drive_unreachable"}
	docNameRe       = regexp.MustCompile(`^kgg_[A-Za-z0-9._-]{1,130}\.json$`)
	deviceRe        = regexp.MustCompile(`^[A-Za-z0-9._-]{1,96}$`)
	errManyDevices  = &apiError{409, "too_many_devices"}
	errKeyEnded     = errors.New("Google nimmt den Schlüssel nicht mehr an")
	errShare        = errors.New("Das Dienstkonto konnte kein Leserecht bekommen. Bitte noch einmal versuchen.")
)

type driveConfig struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	RefreshToken string `json:"refreshToken"`
	FolderID     string `json:"folderId"`
	Account      string `json:"account"` // Address of the signed-in Google account, for display.
	ReaderEmail  string `json:"readerEmail"`
	ReaderKey    string `json:"readerKey"`
	Shared       bool   `json:"shared"` // The service account may read the folder.
}

type accessKey struct {
	value string
	ends  time.Time
}

type Drive struct {
	mu       sync.Mutex
	path     string
	config   driveConfig
	owner    accessKey
	reader   accessKey
	folder   string // name in Google Drive
	state    string // of the sign-in in progress
	verifier string
	http     *http.Client
	now      func() time.Time
	authURL  string
	tokenURL string
	api      string
}

func openDrive(dir string) (*Drive, error) {
	d := &Drive{
		path: filepath.Join(dir, driveFile), http: &http.Client{Timeout: 30 * time.Second}, now: time.Now, folder: driveFolder,
		authURL: "https://accounts.google.com/o/oauth2/v2/auth", tokenURL: "https://oauth2.googleapis.com/token", api: "https://www.googleapis.com",
	}
	raw, err := os.ReadFile(d.path)
	if errors.Is(err, os.ErrNotExist) {
		return d, nil
	}
	if err == nil {
		err = json.Unmarshal(raw, &d.config)
	}
	return d, err
}

// useTestGoogle replaces Google by a stand-in on this computer.
func (d *Drive) useTestGoogle(base string) error {
	if target, err := url.Parse(base); err != nil || target.Scheme != "http" || target.Hostname() != "127.0.0.1" {
		return errors.New("die Test-Adresse muss auf diesem Computer liegen")
	}
	d.authURL, d.tokenURL, d.api = base+"/auth", base+"/token", base
	return nil
}

func (d *Drive) saveLocked() error {
	raw, err := json.MarshalIndent(d.config, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(d.path, raw)
}

type driveStatus struct {
	client, reader, signedIn bool
	account                  string
}

func (d *Drive) status() driveStatus {
	d.mu.Lock()
	defer d.mu.Unlock()
	c := d.config
	return driveStatus{c.ClientID != "", c.ReaderEmail != "", c.RefreshToken != "" && c.FolderID != "", c.Account}
}

// setFile takes either of the two files that the Google console offers: the client
// of a desktop app or the key of the service account that the phones read with.
func (d *Drive) setFile(ctx context.Context, raw []byte) error {
	var file struct {
		Installed struct {
			ClientID     string `json:"client_id"`
			ClientSecret string `json:"client_secret"`
		} `json:"installed"`
		Type  string `json:"type"`
		Email string `json:"client_email"`
		Key   string `json:"private_key"`
	}
	json.Unmarshal(raw, &file)
	d.mu.Lock()
	defer d.mu.Unlock()
	if file.Type == "service_account" && strings.HasSuffix(file.Email, ".gserviceaccount.com") {
		if _, err := readerSigner(file.Key); err != nil {
			return errors.New("Der Schlüssel in dieser Datei ist beschädigt. Bitte lade ihn bei Google neu herunter.")
		}
		d.config.ReaderEmail, d.config.ReaderKey, d.config.Shared = file.Email, file.Key, false
		d.reader = accessKey{}
		if d.config.RefreshToken != "" {
			owner, err := d.ownerLocked()
			if err == nil {
				err = d.shareLocked(ctx, owner)
			}
			if err != nil {
				return errShare
			}
		}
		return d.saveLocked()
	}
	if !strings.HasSuffix(file.Installed.ClientID, ".apps.googleusercontent.com") || file.Installed.ClientSecret == "" {
		return errors.New("Das ist nicht die richtige Datei. Gebraucht wird die JSON-Datei der Desktop-App oder des Dienstkontos.")
	}
	if d.config.ClientID != file.Installed.ClientID {
		// Another client cannot see the files of the old one.
		d.config = driveConfig{ReaderEmail: d.config.ReaderEmail, ReaderKey: d.config.ReaderKey}
	}
	d.config.ClientID, d.config.ClientSecret = file.Installed.ClientID, file.Installed.ClientSecret
	d.owner = accessKey{}
	return d.saveLocked()
}

// shareLocked lets the service account read the folder. It can never write there.
func (d *Drive) shareLocked(ctx context.Context, owner string) error {
	if d.config.ReaderEmail == "" || d.config.Shared {
		return nil
	}
	err := d.fetchJSON(ctx, owner, http.MethodPost, "/drive/v3/files/"+url.PathEscape(d.config.FolderID)+"/permissions?sendNotificationEmail=false&fields=id",
		object{"type": "user", "role": "reader", "emailAddress": d.config.ReaderEmail}, &struct{}{})
	if err != nil {
		log.Printf("Leserecht für das Dienstkonto: %v", err)
		return errShare
	}
	d.config.Shared = true
	return nil
}

func readerSigner(text string) (*rsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(text))
	if block == nil {
		return nil, errors.New("no key")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	key, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("not an RSA key")
	}
	return key, nil
}

func (d *Drive) signInURL() (string, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.config.ClientID == "" {
		return "", errDriveMissing
	}
	d.state, d.verifier = randomHex(16), rand.Text()+rand.Text()
	challenge := sha256.Sum256([]byte(d.verifier))
	return d.authURL + "?" + url.Values{
		"client_id": {d.config.ClientID}, "redirect_uri": {"http://" + setupAddress + driveCallback}, "response_type": {"code"},
		"scope": {driveScope}, "state": {d.state}, "access_type": {"offline"}, "prompt": {"consent"},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(challenge[:])}, "code_challenge_method": {"S256"},
	}.Encode(), nil
}

type tokenAnswer struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	Scope        string `json:"scope"`
	Error        string `json:"error"`
}

func (d *Drive) requestToken(form url.Values) (tokenAnswer, error) {
	var answer tokenAnswer
	response, err := d.http.PostForm(d.tokenURL, form)
	if err != nil {
		log.Printf("Google ist nicht erreichbar: %v", err)
		return answer, errDriveOffline
	}
	defer response.Body.Close()
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&answer); err != nil || response.StatusCode >= 500 {
		return answer, errDriveOffline
	}
	if response.StatusCode != http.StatusOK || answer.AccessToken == "" {
		log.Printf("Google lehnt die Anmeldung ab: %s", answer.Error)
		return answer, errDriveMissing
	}
	return answer, nil
}

// finishSignIn keeps an existing folder, so signing in again loses nothing.
func (d *Drive) finishSignIn(ctx context.Context, state, code string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.state == "" || subtle.ConstantTimeCompare([]byte(state), []byte(d.state)) != 1 {
		return errors.New("Die Anmeldung ist abgelaufen. Bitte noch einmal starten.")
	}
	verifier := d.verifier
	d.state, d.verifier = "", ""
	answer, err := d.requestToken(url.Values{
		"client_id": {d.config.ClientID}, "client_secret": {d.config.ClientSecret}, "grant_type": {"authorization_code"}, "code": {code}, "code_verifier": {verifier}, "redirect_uri": {"http://" + setupAddress + driveCallback},
	})
	if err != nil {
		return errors.New("Google hat die Anmeldung nicht bestätigt. Bitte noch einmal versuchen.")
	}
	if answer.RefreshToken == "" || !slices.Contains(strings.Fields(answer.Scope), driveScope) {
		return errors.New("Bitte erlaube bei Google den Zugriff auf die Dateien dieser App.")
	}
	folder := d.config.FolderID
	if folder != "" {
		var found struct{ Trashed bool }
		err := d.fetchJSON(ctx, answer.AccessToken, http.MethodGet, "/drive/v3/files/"+url.PathEscape(folder)+"?fields=trashed", nil, &found)
		if errors.Is(err, errNotFound) || found.Trashed {
			folder = ""
		} else if err != nil {
			return errors.New("Google Drive antwortet nicht. Bitte noch einmal versuchen.")
		}
	}
	if folder == "" {
		var made struct{ ID string }
		err := d.fetchJSON(ctx, answer.AccessToken, http.MethodPost, "/drive/v3/files?fields=id", object{"name": d.folder, "mimeType": "application/vnd.google-apps.folder"}, &made)
		if err != nil || made.ID == "" {
			log.Printf("Drive-Ordner: %v", err)
			return errors.New("Der Ordner in Google Drive konnte nicht angelegt werden. Ist die Drive-Schnittstelle im Google-Projekt eingeschaltet?")
		}
		folder = made.ID
	}
	var about struct{ User struct{ EmailAddress string } }
	if err := d.fetchJSON(ctx, answer.AccessToken, http.MethodGet, "/drive/v3/about?fields=user(emailAddress)", nil, &about); err != nil {
		log.Printf("Name des Google-Kontos: %v", err)
	}
	if folder != d.config.FolderID {
		d.config.Shared = false
	}
	d.config.RefreshToken, d.config.FolderID, d.config.Account = answer.RefreshToken, folder, about.User.EmailAddress
	d.owner = d.keyFrom(answer)
	if err := d.shareLocked(ctx, answer.AccessToken); err != nil {
		d.saveLocked() // The sign-in itself worked; choosing the file again repeats the last step.
		return err
	}
	return d.saveLocked()
}

func (d *Drive) keyFrom(answer tokenAnswer) accessKey {
	return accessKey{answer.AccessToken, d.now().Add(time.Duration(answer.ExpiresIn) * time.Second)}
}

// ownerLocked returns Kayus' own key. It can change and delete exercises, so it never leaves this computer.
func (d *Drive) ownerLocked() (string, error) {
	if d.config.RefreshToken == "" || d.config.FolderID == "" {
		return "", errDriveMissing
	}
	if d.owner.value == "" || d.owner.ends.Sub(d.now()) < minKeyLifetime {
		answer, err := d.requestToken(url.Values{
			"client_id": {d.config.ClientID}, "client_secret": {d.config.ClientSecret}, "grant_type": {"refresh_token"}, "refresh_token": {d.config.RefreshToken},
		})
		if err != nil {
			return "", err
		}
		d.owner = d.keyFrom(answer)
	}
	return d.owner.value, nil
}

// phoneKey returns a key with at least ten minutes left. It belongs to the service
// account, so Google itself refuses every change with it. A phone whose key Google
// refused early passes it as refused and gets a new one.
func (d *Drive) phoneKey(refused string) (key, folder string, left time.Duration, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.config.FolderID == "" || !d.config.Shared {
		return "", "", 0, errDriveMissing
	}
	if d.reader.value == "" || tokenHash(d.reader.value) == refused || d.reader.ends.Sub(d.now()) < minKeyLifetime {
		signer, err := readerSigner(d.config.ReaderKey)
		if err != nil {
			return "", "", 0, errDriveMissing
		}
		part := func(value object) string {
			raw, _ := json.Marshal(value)
			return base64.RawURLEncoding.EncodeToString(raw)
		}
		start := d.now().Unix()
		signed := part(object{"alg": "RS256", "typ": "JWT"}) + "." + part(object{
			"iss": d.config.ReaderEmail, "scope": readerScope, "aud": d.tokenURL, "iat": start, "exp": start + 3600,
		})
		sum := sha256.Sum256([]byte(signed))
		signature, err := rsa.SignPKCS1v15(rand.Reader, signer, crypto.SHA256, sum[:])
		if err != nil {
			return "", "", 0, err
		}
		answer, err := d.requestToken(url.Values{
			"grant_type": {"urn:ietf:params:oauth:grant-type:jwt-bearer"}, "assertion": {signed + "." + base64.RawURLEncoding.EncodeToString(signature)},
		})
		if err != nil {
			return "", "", 0, err
		}
		d.reader = d.keyFrom(answer)
	}
	return d.reader.value, d.config.FolderID, d.reader.ends.Sub(d.now()), nil
}

type driveEntry struct{ ID, Name string }

func (d *Drive) entries(ctx context.Context, key, folder string) ([]driveEntry, error) {
	var files []driveEntry
	query := url.Values{"q": {"'" + folder + "' in parents and trashed = false"}, "fields": {"nextPageToken,files(id,name)"}, "pageSize": {"1000"}, "orderBy": {"modifiedTime desc"}}
	for {
		var page struct {
			Files         []driveEntry
			NextPageToken string
		}
		if err := d.fetchJSON(ctx, key, http.MethodGet, "/drive/v3/files?"+query.Encode(), nil, &page); err != nil {
			return nil, err
		}
		files = append(files, page.Files...)
		if page.NextPageToken == "" {
			return files, nil
		}
		query.Set("pageToken", page.NextPageToken)
	}
}

// uploadSlot opens one upload at Google for the file of this account and device. The
// address it returns works without a key, but only for the content of this one file.
func (d *Drive) uploadSlot(ctx context.Context, account, device string) (string, error) {
	if !deviceRe.MatchString(device) {
		return "", errBadRequest
	}
	d.mu.Lock() // Also keeps two requests from creating the same file twice.
	defer d.mu.Unlock()
	key, err := d.ownerLocked()
	if err != nil {
		return "", err
	}
	files, err := d.entries(ctx, key, d.config.FolderID)
	if errors.Is(err, errKeyEnded) { // Google can end a key early.
		d.owner = accessKey{}
		if key, err = d.ownerLocked(); err != nil {
			return "", err
		}
		files, err = d.entries(ctx, key, d.config.FolderID)
	}
	if err != nil {
		log.Printf("Drive-Ordner: %v", err)
		return "", errDriveOffline
	}
	name, own := "kgg_"+account+"."+device+".json", 0
	method, path := http.MethodPost, "/upload/drive/v3/files"
	body := object{"name": name, "parents": []string{d.config.FolderID}}
	for _, file := range files {
		if strings.HasPrefix(file.Name, "kgg_"+account+".") {
			own++
		}
		if file.Name == name && method == http.MethodPost {
			method, path, body = http.MethodPatch, path+"/"+url.PathEscape(file.ID), object{}
		}
	}
	if method == http.MethodPost && own >= maxDevices {
		return "", errManyDevices
	}
	raw, _ := json.Marshal(body)
	response, err := d.fetch(ctx, key, method, path+"?uploadType=resumable", raw)
	if err != nil {
		log.Printf("Upload vorbereiten: %v", err)
		return "", errDriveOffline
	}
	response.Body.Close()
	slot := response.Header.Get("Location")
	if !strings.HasPrefix(slot, d.api+"/") {
		return "", errDriveOffline
	}
	return slot, nil
}

// check proves with a small test file that Google enforces what this program relies
// on: uploads need no key, phone keys can read, and phone keys cannot change or delete.
func (d *Drive) check(ctx context.Context) error {
	reader, folder, _, err := d.phoneKey("")
	if err != nil {
		return errors.New("Google gibt keinen Leseschlüssel. Ist die Datei des Dienstkontos übernommen?")
	}
	const account, device = "pruefung", "pruefung"
	slot, err := d.uploadSlot(ctx, account, device)
	if err != nil {
		return errors.New("Google nimmt keine neue Datei an.")
	}
	content := `{"pruefung":"` + rand.Text() + `"}`
	if status, _, err := d.send(ctx, "", http.MethodPut, slot, []byte(content)); err != nil || status != http.StatusOK && status != http.StatusCreated {
		return fmt.Errorf("Das Hochladen ohne Schlüssel klappt nicht (Antwort %d).", status)
	}
	d.mu.Lock()
	owner, err := d.ownerLocked()
	d.mu.Unlock()
	if err != nil {
		return err
	}
	files, err := d.entries(ctx, owner, folder)
	if err != nil {
		return errors.New("Der Ordner lässt sich nicht lesen.")
	}
	id := ""
	for _, file := range files {
		if file.Name == "kgg_"+account+"."+device+".json" {
			id = file.ID
		}
	}
	if id == "" {
		return errors.New("Die Prüfdatei ist nicht im Ordner angekommen.")
	}
	file := d.api + "/drive/v3/files/" + url.PathEscape(id)
	defer d.send(context.WithoutCancel(ctx), owner, http.MethodDelete, file, nil)
	read := func() bool {
		status, raw, err := d.send(ctx, reader, http.MethodGet, file+"?alt=media", nil)
		return err == nil && status == http.StatusOK && string(raw) == content
	}
	for try := 0; !read(); try++ { // A new permission can need a moment.
		if try == 5 {
			return errors.New("Der Leseschlüssel kann die Prüfdatei nicht lesen. Bitte in ein paar Minuten noch einmal prüfen.")
		}
		time.Sleep(time.Second)
	}
	for _, attempt := range []struct{ method, address, body string }{
		{http.MethodPatch, file, `{"trashed":true}`},
		{http.MethodPatch, d.api + "/upload/drive/v3/files/" + url.PathEscape(id) + "?uploadType=media", `{"pruefung":"fremd"}`},
		{http.MethodPost, d.api + "/drive/v3/files", `{"name":"fremd","parents":["` + folder + `"]}`},
		{http.MethodDelete, file, ""},
	} {
		status, _, err := d.send(ctx, reader, attempt.method, attempt.address, []byte(attempt.body))
		if err != nil {
			return errors.New("Google Drive antwortet nicht. Bitte noch einmal prüfen.")
		}
		if status != http.StatusForbidden && status != http.StatusNotFound {
			return fmt.Errorf("Achtung: Die Sperre greift nicht (Antwort %d). Bitte so nicht einsetzen.", status)
		}
	}
	if !read() {
		return errors.New("Achtung: Die Prüfdatei wurde verändert. Bitte so nicht einsetzen.")
	}
	return nil
}

// send returns every answer of Google, also a refusal.
func (d *Drive) send(ctx context.Context, key, method, address string, body []byte) (int, []byte, error) {
	request, err := http.NewRequestWithContext(ctx, method, address, bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	if key != "" {
		request.Header.Set("Authorization", "Bearer "+key)
	}
	if len(body) > 0 {
		request.Header.Set("Content-Type", "application/json; charset=UTF-8")
	}
	response, err := d.http.Do(request)
	if err != nil {
		return 0, nil, err
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(response.Body, 64<<10))
	return response.StatusCode, raw, err
}

func (d *Drive) fetch(ctx context.Context, key, method, path string, body []byte) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, method, d.api+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+key)
	if body != nil {
		request.Header.Set("Content-Type", "application/json; charset=UTF-8")
	}
	response, err := d.http.Do(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		response.Body.Close()
		if response.StatusCode == http.StatusNotFound {
			return nil, errNotFound
		}
		if response.StatusCode == http.StatusUnauthorized {
			return nil, errKeyEnded
		}
		return nil, fmt.Errorf("Google Drive antwortet mit %d", response.StatusCode)
	}
	return response, nil
}

func (d *Drive) fetchJSON(ctx context.Context, key, method, path string, body, into any) error {
	var raw []byte
	if body != nil {
		raw, _ = json.Marshal(body)
	}
	response, err := d.fetch(ctx, key, method, path, raw)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	return json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(into)
}

// backup copies the exercises next to the daily copy of the accounts.
func (d *Drive) backup(ctx context.Context, target string, now time.Time) error {
	day := filepath.Join(target, now.Format(backupNameLayout))
	final := filepath.Join(day, exerciseBackup)
	if _, err := os.Stat(final); err == nil {
		return nil
	}
	if !d.status().signedIn {
		return nil
	}
	d.mu.Lock()
	key, err := d.ownerLocked()
	folder := d.config.FolderID
	d.mu.Unlock()
	if err != nil {
		return err
	}
	files, err := d.entries(ctx, key, folder)
	if err != nil {
		return err
	}
	slices.Reverse(files) // The newest file wins if a name exists twice.
	temporary, err := os.MkdirTemp(day, ".tmp-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temporary)
	for _, file := range files {
		if !docNameRe.MatchString(file.Name) {
			continue
		}
		response, err := d.fetch(ctx, key, http.MethodGet, "/drive/v3/files/"+url.PathEscape(file.ID)+"?alt=media", nil)
		if err != nil {
			return err
		}
		raw, err := io.ReadAll(io.LimitReader(response.Body, maxDocBytes+1))
		response.Body.Close()
		if err != nil {
			return err
		}
		if len(raw) > maxDocBytes {
			log.Printf("Sicherung ohne %s: Datei ist zu groß", file.Name)
			continue
		}
		if err := writeAtomic(filepath.Join(temporary, file.Name), raw); err != nil {
			return err
		}
	}
	return os.Rename(temporary, final)
}
