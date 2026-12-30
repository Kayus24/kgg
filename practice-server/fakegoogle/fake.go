// Package fakegoogle stands in for the few parts of Google sign-in and Drive
// that the practice program and the app use. Tests only.
package fakegoogle

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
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
	challenge string
	count     int
	keys      map[string]bool
	uploads   map[string]File
	mux       *http.ServeMux
}

func New() *Google {
	g := &Google{Files: map[string]*File{}, ExpiresIn: 3599, keys: map[string]bool{}, uploads: map[string]File{}, mux: http.NewServeMux()}
	g.mux.HandleFunc("GET /auth", g.auth)
	g.mux.HandleFunc("POST /token", g.token)
	g.mux.HandleFunc("GET /drive/v3/files", g.signedIn(g.list))
	g.mux.HandleFunc("POST /drive/v3/files", g.signedIn(g.createFolder))
	g.mux.HandleFunc("GET /drive/v3/files/{id}", g.signedIn(g.get))
	g.mux.HandleFunc("POST /upload/drive/v3/files", g.signedIn(g.startUpload))
	g.mux.HandleFunc("POST /upload/drive/v3/files/{id}", g.signedIn(g.startUpload))
	g.mux.HandleFunc("PUT /upload/session/{id}", g.finishUpload)
	g.mux.HandleFunc("POST /test/end-keys", func(http.ResponseWriter, *http.Request) { g.keys = map[string]bool{} })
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
	case r.FormValue("client_secret") != "test-secret":
	case r.FormValue("grant_type") == "authorization_code" && r.FormValue("code") == "test-code" && base64.RawURLEncoding.EncodeToString(sum[:]) == g.challenge:
		answer["refresh_token"] = RefreshToken
		fallthrough
	case r.FormValue("refresh_token") == RefreshToken:
		key := g.next("test-key-")
		g.keys[key] = true
		answer["access_token"] = key
		json.NewEncoder(w).Encode(answer)
		return
	}
	w.WriteHeader(http.StatusBadRequest)
	io.WriteString(w, `{"error":"invalid_grant"}`)
}

func (g *Google) signedIn(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !g.keys[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")] {
			http.Error(w, `{"error":{"code":401}}`, http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

func (g *Google) list(w http.ResponseWriter, r *http.Request) {
	files := []map[string]any{}
	for order := g.count; order > 0; order-- { // newest first
		for _, file := range g.Files {
			if file.order == order && r.FormValue("q") == "'"+file.Parent+"' in parents and trashed = false" {
				sum := sha256.Sum256(file.Content)
				files = append(files, map[string]any{"id": file.ID, "name": file.Name, "size": fmt.Sprint(len(file.Content)), "sha256Checksum": hex.EncodeToString(sum[:])})
			}
		}
	}
	json.NewEncoder(w).Encode(map[string]any{"files": files})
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
	if existing := g.Files[target.ID]; existing != nil && r.Header.Get("X-HTTP-Method-Override") == "PATCH" {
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
	target.Content, _ = io.ReadAll(r.Body)
	g.next("")
	target.order = g.count
	g.Files[target.ID] = &target
	json.NewEncoder(w).Encode(map[string]any{"id": target.ID})
}
