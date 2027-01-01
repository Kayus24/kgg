// Package fakegoogle stands in for the few parts of Google sign-in and Drive
// that the practice program and the app use. Tests only.
package fakegoogle

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
)

const RefreshToken = "test-refresh"

type File struct {
	ID, Name, Parent string
	Content          []byte
	order            int
}

type Google struct {
	mu        sync.Mutex
	Files     map[string]*File
	Requests  []string
	ExpiresIn int
	// LetReaderWrite breaks the promise that the practice program checks.
	LetReaderWrite bool
	challenge      string
	count          int
	keys           map[string]string // key to "owner" or "reader"
	shared         map[string]bool   // folders the service account may read
	reader         *rsa.PrivateKey
	uploads        map[string]File
	mux            *http.ServeMux
}

func New() *Google {
	g := &Google{Files: map[string]*File{}, ExpiresIn: 3599, keys: map[string]string{}, shared: map[string]bool{}, uploads: map[string]File{}, mux: http.NewServeMux()}
	g.mux.HandleFunc("GET /auth", g.auth)
	g.mux.HandleFunc("POST /token", g.token)
	g.mux.HandleFunc("GET /drive/v3/files", g.signedIn(g.list))
	g.mux.HandleFunc("POST /drive/v3/files", g.signedIn(g.createFolder))
	g.mux.HandleFunc("GET /drive/v3/files/{id}", g.signedIn(g.get))
	g.mux.HandleFunc("POST /upload/drive/v3/files", g.signedIn(g.startUpload))
	g.mux.HandleFunc("PATCH /upload/drive/v3/files/{id}", g.signedIn(g.startUpload))
	g.mux.HandleFunc("PATCH /drive/v3/files/{id}", g.signedIn(func(http.ResponseWriter, *http.Request) {}))
	g.mux.HandleFunc("DELETE /drive/v3/files/{id}", g.signedIn(func(w http.ResponseWriter, r *http.Request) {
		delete(g.Files, r.PathValue("id"))
		w.WriteHeader(http.StatusNoContent)
	}))
	g.mux.HandleFunc("POST /drive/v3/files/{id}/permissions", g.signedIn(g.share))
	g.mux.HandleFunc("GET /drive/v3/about", g.signedIn(func(w http.ResponseWriter, _ *http.Request) {
		io.WriteString(w, `{"user":{"emailAddress":"praxis@example.com"}}`)
	}))
	g.mux.HandleFunc("PUT /upload/session/{id}", g.finishUpload)
	g.mux.HandleFunc("POST /test/end-keys", func(http.ResponseWriter, *http.Request) { g.keys = map[string]string{} })
	g.mux.HandleFunc("GET /test/reader.json", func(w http.ResponseWriter, _ *http.Request) { w.Write(g.readerFile()) })
	g.mux.HandleFunc("GET /test/requests", func(w http.ResponseWriter, _ *http.Request) {
		json.NewEncoder(w).Encode(g.Requests)
		g.Requests = nil
	})
	return g
}

func (g *Google) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !strings.HasPrefix(r.URL.Path, "/test/") {
		g.Requests = append(g.Requests, r.Method+" "+r.URL.Path)
	}
	g.mux.ServeHTTP(w, r)
}

// Order makes files added directly visible to list, the last one as newest.
func (g *Google) Order(ids ...string) {
	for _, id := range ids {
		g.next("")
		g.Files[id].order = g.count
	}
}

func (g *Google) next(prefix string) string { g.count++; return fmt.Sprintf("%s%d", prefix, g.count) }

func (g *Google) auth(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("access_type") != "offline" || q.Get("code_challenge_method") != "S256" || !strings.HasSuffix(q.Get("scope"), "/auth/drive.file") {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	g.challenge = q.Get("code_challenge")
	http.Redirect(w, r, q.Get("redirect_uri")+"?"+url.Values{"state": {q.Get("state")}, "code": {"test-code"}}.Encode(), http.StatusSeeOther)
}

func (g *Google) token(w http.ResponseWriter, r *http.Request) {
	answer := map[string]any{"expires_in": g.ExpiresIn, "scope": "https://www.googleapis.com/auth/drive.file", "token_type": "Bearer"}
	sum := sha256.Sum256([]byte(r.FormValue("code_verifier")))
	switch {
	case r.FormValue("assertion") != "":
		if g.validAssertion(r.FormValue("assertion"), r.Host) {
			key := g.next("test-key-")
			g.keys[key] = "reader"
			answer["access_token"] = key
			json.NewEncoder(w).Encode(answer)
			return
		}
	case r.FormValue("client_secret") != "test-secret":
	case r.FormValue("grant_type") == "authorization_code" && r.FormValue("code") == "test-code" && base64.RawURLEncoding.EncodeToString(sum[:]) == g.challenge:
		answer["refresh_token"] = RefreshToken
		fallthrough
	case r.FormValue("refresh_token") == RefreshToken:
		key := g.next("test-key-")
		g.keys[key] = "owner"
		answer["access_token"] = key
		json.NewEncoder(w).Encode(answer)
		return
	}
	w.WriteHeader(http.StatusBadRequest)
	io.WriteString(w, `{"error":"invalid_grant"}`)
}

func (g *Google) signedIn(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		role := g.keys[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")]
		if role == "" {
			http.Error(w, `{"error":{"code":401}}`, http.StatusUnauthorized)
			return
		}
		if role == "reader" && !g.LetReaderWrite {
			if r.Method != http.MethodGet {
				http.Error(w, `{"error":{"code":403}}`, http.StatusForbidden)
				return
			}
			if file := g.Files[r.PathValue("id")]; file != nil && !g.shared[file.Parent] {
				http.Error(w, `{"error":{"code":404}}`, http.StatusNotFound)
				return
			}
		}
		w.Header().Set("Test-Role", role)
		next(w, r)
	}
}

func (g *Google) list(w http.ResponseWriter, r *http.Request) {
	files := []map[string]any{}
	for order := g.count; order > 0; order-- { // newest first
		for _, file := range g.Files {
			if file.order == order && (w.Header().Get("Test-Role") == "owner" || g.shared[file.Parent]) && r.FormValue("q") == "'"+file.Parent+"' in parents and trashed = false" {
				sum := sha256.Sum256(file.Content)
				files = append(files, map[string]any{"id": file.ID, "name": file.Name, "size": fmt.Sprint(len(file.Content)), "sha256Checksum": hex.EncodeToString(sum[:])})
			}
		}
	}
	// Google may return fewer files than asked for, so every page here holds one.
	answer := map[string]any{}
	start, _ := strconv.Atoi(r.FormValue("pageToken"))
	end := min(start+1, len(files))
	answer["files"] = files[min(start, end):end]
	if end < len(files) && strings.Contains(r.FormValue("fields"), "nextPageToken") {
		answer["nextPageToken"] = strconv.Itoa(end)
	}
	json.NewEncoder(w).Encode(answer)
}

func (g *Google) createFolder(w http.ResponseWriter, r *http.Request) {
	var in struct{ Name string }
	json.NewDecoder(r.Body).Decode(&in)
	file := &File{ID: g.next("folder"), Name: in.Name}
	file.order = g.count
	g.Files[file.ID] = file
	json.NewEncoder(w).Encode(map[string]any{"id": file.ID})
}

func (g *Google) get(w http.ResponseWriter, r *http.Request) {
	file := g.Files[r.PathValue("id")]
	if file == nil {
		http.Error(w, `{"error":{"code":404}}`, http.StatusNotFound)
	} else if r.FormValue("alt") == "media" {
		w.Write(file.Content)
	} else {
		json.NewEncoder(w).Encode(map[string]any{"trashed": false})
	}
}

func (g *Google) startUpload(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name    string
		Parents []string
	}
	json.NewDecoder(r.Body).Decode(&in)
	target := File{ID: r.PathValue("id"), Name: in.Name}
	if existing := g.Files[target.ID]; existing != nil && r.Method == http.MethodPatch {
		target = *existing
	} else if target.ID == "" && len(in.Parents) == 1 && g.Files[in.Parents[0]] != nil {
		target.ID, target.Parent = g.next("file"), in.Parents[0]
	} else {
		http.Error(w, `{"error":{"code":404}}`, http.StatusNotFound)
		return
	}
	session := g.next("upload")
	g.uploads[session] = target
	w.Header().Set("Location", "http://"+r.Host+"/upload/session/"+session)
}

func (g *Google) finishUpload(w http.ResponseWriter, r *http.Request) {
	target, ok := g.uploads[r.PathValue("id")]
	if !ok {
		http.Error(w, `{"error":{"code":404}}`, http.StatusNotFound)
		return
	}
	delete(g.uploads, r.PathValue("id"))
	target.Content, _ = io.ReadAll(r.Body)
	g.next("")
	target.order = g.count
	g.Files[target.ID] = &target
	json.NewEncoder(w).Encode(map[string]any{"id": target.ID})
}

const readerEmail = "handys@test.iam.gserviceaccount.com"

// ReaderFile is the key file of the service account, as the Google console offers it.
func (g *Google) ReaderFile() []byte {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.readerFile()
}

func (g *Google) readerFile() []byte {
	if g.reader == nil {
		g.reader, _ = rsa.GenerateKey(rand.Reader, 2048)
	}
	raw, _ := x509.MarshalPKCS8PrivateKey(g.reader)
	file, _ := json.Marshal(map[string]string{"type": "service_account", "client_email": readerEmail, "private_key": string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: raw}))})
	return file
}

func (g *Google) validAssertion(assertion, host string) bool {
	parts := strings.Split(assertion, ".")
	if len(parts) != 3 || g.reader == nil {
		return false
	}
	raw, _ := base64.RawURLEncoding.DecodeString(parts[1])
	var claims struct{ Iss, Scope, Aud string }
	json.Unmarshal(raw, &claims)
	signature, _ := base64.RawURLEncoding.DecodeString(parts[2])
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	return claims.Iss == readerEmail && strings.HasSuffix(claims.Scope, "/auth/drive.readonly") && claims.Aud == "http://"+host+"/token" &&
		rsa.VerifyPKCS1v15(&g.reader.PublicKey, crypto.SHA256, sum[:], signature) == nil
}

func (g *Google) share(w http.ResponseWriter, r *http.Request) {
	var in struct{ Type, Role, EmailAddress string }
	json.NewDecoder(r.Body).Decode(&in)
	if in.Type != "user" || in.Role != "reader" || in.EmailAddress != readerEmail || g.Files[r.PathValue("id")] == nil {
		http.Error(w, `{"error":{"code":400}}`, http.StatusBadRequest)
		return
	}
	g.shared[r.PathValue("id")] = true
	io.WriteString(w, `{"id":"1"}`)
}
