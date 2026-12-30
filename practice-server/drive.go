package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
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
// this program only keeps the Google sign-in and hands approved accounts a key
// that ends after about an hour. The scope drive.file limits every key to files
// this program's Google client created, so other Drive files stay closed.
const (
	driveFile      = "google.json"
	driveScope     = "https://www.googleapis.com/auth/drive.file"
	driveFolder    = "KGG Praxis-Übungen"
	driveCallback  = "/google/callback"
	exerciseBackup = "uebungen"
	minKeyLifetime = 10 * time.Minute
	maxDocBytes    = 8_000_000
)

var (
	errDriveMissing = &apiError{503, "drive_not_connected"}
	errDriveOffline = &apiError{503, "drive_unreachable"}
	docNameRe       = regexp.MustCompile(`^kgg_[A-Za-z0-9._-]{1,96}\.json$`)
)

type driveConfig struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	RefreshToken string `json:"refreshToken"`
	FolderID     string `json:"folderId"`
}

type Drive struct {
	mu       sync.Mutex
	path     string
	config   driveConfig
	key      string
	expires  time.Time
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
		path: filepath.Join(dir, driveFile), http: &http.Client{Timeout: 30 * time.Second}, now: time.Now,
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

func (d *Drive) status() (hasClient, connected bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.config.ClientID != "", d.config.RefreshToken != "" && d.config.FolderID != ""
}

// setClient reads the file that the Google console offers for a desktop app.
func (d *Drive) setClient(raw []byte) error {
	var file struct {
		Installed struct {
			ClientID     string `json:"client_id"`
			ClientSecret string `json:"client_secret"`
		} `json:"installed"`
	}
	if json.Unmarshal(raw, &file) != nil || !strings.HasSuffix(file.Installed.ClientID, ".apps.googleusercontent.com") || file.Installed.ClientSecret == "" {
		return errors.New("Das ist nicht die richtige Datei. Gebraucht wird die JSON-Datei einer Desktop-App.")
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.config.ClientID != file.Installed.ClientID {
		// Another client cannot see the files of the old one.
		d.config = driveConfig{}
	}
	d.config.ClientID, d.config.ClientSecret = file.Installed.ClientID, file.Installed.ClientSecret
	d.key = ""
	return d.saveLocked()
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
	form.Set("client_id", d.config.ClientID)
	form.Set("client_secret", d.config.ClientSecret)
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
		"grant_type": {"authorization_code"}, "code": {code}, "code_verifier": {verifier}, "redirect_uri": {"http://" + setupAddress + driveCallback},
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
		err := d.fetchJSON(ctx, answer.AccessToken, http.MethodPost, "/drive/v3/files?fields=id", object{"name": driveFolder, "mimeType": "application/vnd.google-apps.folder"}, &made)
		if err != nil || made.ID == "" {
			log.Printf("Drive-Ordner: %v", err)
			return errors.New("Der Ordner in Google Drive konnte nicht angelegt werden. Ist die Drive-Schnittstelle im Google-Projekt eingeschaltet?")
		}
		folder = made.ID
	}
	d.config.RefreshToken, d.config.FolderID = answer.RefreshToken, folder
	d.useKeyLocked(answer)
	return d.saveLocked()
}

func (d *Drive) useKeyLocked(answer tokenAnswer) {
	d.key, d.expires = answer.AccessToken, d.now().Add(time.Duration(answer.ExpiresIn)*time.Second)
}

// phoneKey returns a key with at least ten minutes left. A phone whose key Google
// refused early passes it as refused and gets a new one.
func (d *Drive) phoneKey(refused string) (key, folder string, left time.Duration, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.config.RefreshToken == "" || d.config.FolderID == "" {
		return "", "", 0, errDriveMissing
	}
	if d.key == "" || tokenHash(d.key) == refused || d.expires.Sub(d.now()) < minKeyLifetime {
		answer, err := d.requestToken(url.Values{"grant_type": {"refresh_token"}, "refresh_token": {d.config.RefreshToken}})
		if err != nil {
			return "", "", 0, err
		}
		d.useKeyLocked(answer)
	}
	return d.key, d.config.FolderID, d.expires.Sub(d.now()), nil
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

// backup copies the exercises next to the daily copy of the accounts. A phone
// key can also change and delete files in the folder, but never this copy.
func (d *Drive) backup(ctx context.Context, target string, now time.Time) error {
	day := filepath.Join(target, now.Format(backupNameLayout))
	final := filepath.Join(day, exerciseBackup)
	if _, err := os.Stat(final); err == nil {
		return nil
	}
	if _, connected := d.status(); !connected {
		return nil
	}
	key, folder, _, err := d.phoneKey("")
	if err != nil {
		return err
	}
	var list struct {
		Files []struct{ ID, Name string }
	}
	query := url.Values{"q": {"'" + folder + "' in parents and trashed = false"}, "fields": {"files(id,name)"}, "pageSize": {"1000"}, "orderBy": {"modifiedTime"}}
	if err := d.fetchJSON(ctx, key, http.MethodGet, "/drive/v3/files?"+query.Encode(), nil, &list); err != nil {
		return err
	}
	temporary, err := os.MkdirTemp(day, ".tmp-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temporary)
	for _, file := range list.Files {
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
