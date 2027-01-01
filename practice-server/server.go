package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	avatarCount = 24
	joinPage    = "https://kayus24.github.io/kgg/beitritt/"
)

type object = map[string]any

type apiError struct {
	status int
	code   string
}

func (e *apiError) Error() string { return e.code }

var (
	errBadRequest   = &apiError{400, "bad_request"}
	errBadName      = &apiError{400, "invalid_name"}
	errBadPassword  = &apiError{400, "invalid_password"}
	errLogin        = &apiError{401, "login_failed"}
	errNoSession    = &apiError{401, "not_logged_in"}
	errForbidden    = &apiError{403, "not_approved"}
	errNotAdmin     = &apiError{403, "admin_only"}
	errJoinCode     = &apiError{403, "invalid_join_code"}
	errNotFound     = &apiError{404, "not_found"}
	errNameTaken    = &apiError{409, "name_taken"}
	errAdminFixed   = &apiError{409, "admin_protected"}
	errTooLarge     = &apiError{413, "too_large"}
	errTooManyTries = &apiError{429, "try_later"}
	errQueueFull    = &apiError{429, "too_many_requests_pending"}
)

// limiter counts events per key inside a fixed window.
type limiter struct {
	mu     sync.Mutex
	window time.Duration
	hits   map[string]*hit
}

type hit struct {
	count int
	until time.Time
}

func newLimiter(window time.Duration) *limiter {
	return &limiter{window: window, hits: map[string]*hit{}}
}

func (l *limiter) add(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for other, entry := range l.hits {
		if now.After(entry.until) {
			delete(l.hits, other)
		}
	}
	if l.hits[key] == nil {
		l.hits[key] = &hit{until: now.Add(l.window)}
	}
	l.hits[key].count++
}

func (l *limiter) blocked(key string, limit int, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	entry := l.hits[key]
	return entry != nil && now.Before(entry.until) && entry.count >= limit
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.hits, key)
}

type Server struct {
	store       *Store
	drive       *Drive
	fingerprint string
	port        string
	now         func() time.Time
	logins      *limiter
	joins       *limiter
	autostart   autostart
	hashing     chan struct{} // Password hashing is slow on purpose; cap parallel work.
	dummy       Password
}

func newServer(store *Store, drive *Drive, fingerprint, port string) *Server {
	return &Server{
		store: store, drive: drive, fingerprint: fingerprint, port: port, now: time.Now,
		logins: newLimiter(15 * time.Minute), joins: newLimiter(time.Hour),
		hashing: make(chan struct{}, 2), dummy: hashPassword(randomHex(16)),
	}
}

type accountView struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Avatar    int       `json:"avatar"`
	Status    string    `json:"status"`
	Admin     bool      `json:"admin"`
	MayDelete bool      `json:"mayDelete"`
	CreatedAt time.Time `json:"createdAt"`
}

func viewOf(a *Account) accountView {
	return accountView{a.ID, a.Name, a.Avatar, a.Status, a.Admin, a.Admin || a.MayDelete, a.CreatedAt}
}

type call struct {
	*http.Request
	w       http.ResponseWriter
	account *Account // Read-only snapshot, set for signed-in calls.
	token   string
}

type handler func(*call) (any, error)

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	handle := func(pattern string, fn handler) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			result, err := fn(&call{Request: r, w: w})
			respond(w, result, err)
		})
	}
	handle("GET /v1/info", func(*call) (any, error) { return object{"service": "kgg-praxis", "api": 1}, nil })
	handle("POST /v1/register", s.register)
	handle("POST /v1/login", s.login)
	handle("GET /v1/me", s.signedIn(s.me))
	handle("POST /v1/logout", s.signedIn(s.logout))
	handle("POST /v1/me/password", s.signedIn(s.changePassword))
	handle("GET /v1/drive", s.approved(s.driveKey))
	handle("GET /v1/drive/{refused}", s.approved(s.driveKey))
	handle("POST /v1/drive/upload", s.approved(s.uploadSlot))
	handle("GET /v1/admin/accounts", s.admin(s.listAccounts))
	handle("POST /v1/admin/accounts/{id}/status", s.admin(s.setStatus))
	handle("POST /v1/admin/accounts/{id}/delete-right", s.admin(s.setDeleteRight))
	handle("POST /v1/admin/accounts/{id}/password", s.admin(s.resetPassword))
	handle("DELETE /v1/admin/accounts/{id}", s.admin(s.deleteAccount))
	handle("GET /v1/admin/join", s.admin(s.joinInfo))
	handle("POST /v1/admin/join/rotate", s.admin(s.rotateJoin))
	return localOnly(mux)
}

// localOnly is a second lock in case a router forwards the port by mistake.
func localOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := net.ParseIP(clientIP(r))
		if ip == nil || !(ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()) {
			respond(w, nil, &apiError{403, "local_network_only"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return ""
	}
	return host
}

func respond(w http.ResponseWriter, result any, err error) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if err != nil {
		var known *apiError
		if !errors.As(err, &known) {
			log.Printf("Interner Fehler: %v", err)
			known = &apiError{500, "server_error"}
		}
		w.WriteHeader(known.status)
		json.NewEncoder(w).Encode(object{"error": known.code})
		return
	}
	json.NewEncoder(w).Encode(result)
}

func (c *call) body(limit int64) ([]byte, error) {
	raw, err := io.ReadAll(http.MaxBytesReader(c.w, c.Body, limit))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return nil, errTooLarge
	}
	if err != nil {
		return nil, errBadRequest
	}
	return raw, nil
}

func (c *call) read(into any) error {
	raw, err := c.body(16 << 10)
	if err != nil {
		return err
	}
	if json.Unmarshal(raw, into) != nil {
		return errBadRequest
	}
	return nil
}

func (s *Server) signedIn(next handler) handler {
	return func(c *call) (any, error) {
		token, ok := strings.CutPrefix(c.Header.Get("Authorization"), "Bearer ")
		if !ok || token == "" {
			return nil, errNoSession
		}
		hash := tokenHash(token)
		s.store.view(func(state *State) {
			for _, account := range state.Accounts {
				for _, session := range account.Sessions {
					if session.TokenHash == hash && s.now().Before(session.Expires) {
						snapshot := *account
						c.account = &snapshot
					}
				}
			}
		})
		if c.account == nil {
			return nil, errNoSession
		}
		c.token = hash
		return next(c)
	}
}

func (s *Server) approved(next handler) handler {
	return s.signedIn(func(c *call) (any, error) {
		if c.account.Status != statusApproved {
			return nil, errForbidden
		}
		return next(c)
	})
}

func (s *Server) admin(next handler) handler {
	return s.signedIn(func(c *call) (any, error) {
		if !c.account.Admin {
			return nil, errNotAdmin
		}
		return next(c)
	})
}

func cleanName(raw string) (string, error) {
	name := strings.Join(strings.Fields(raw), " ")
	length := utf8.RuneCountInString(name)
	if length < 2 || length > 40 {
		return "", errBadName
	}
	for _, r := range name {
		if !unicode.IsPrint(r) {
			return "", errBadName
		}
	}
	return name, nil
}

// checkPassword sets no length on purpose: the practice owner wants none. Only empty is refused.
func checkPassword(password string) error {
	if password == "" {
		return errBadPassword
	}
	return nil
}

func (s *Server) hash(password string) Password {
	s.hashing <- struct{}{}
	defer func() { <-s.hashing }()
	return hashPassword(password)
}

func (s *Server) verify(stored Password, password string) bool {
	s.hashing <- struct{}{}
	defer func() { <-s.hashing }()
	return stored.matches(password)
}

func (s *Server) newSession(account *Account) string {
	token := randomHex(32)
	live := []Session{{TokenHash: tokenHash(token), Expires: s.now().Add(sessionLifetime)}}
	for _, session := range account.Sessions {
		if s.now().Before(session.Expires) && len(live) < maxSessions {
			live = append(live, session)
		}
	}
	account.Sessions = live
	return token
}

func (s *Server) register(c *call) (any, error) {
	var in struct {
		JoinCode, Name, Password string
		Avatar                   int
	}
	if err := c.read(&in); err != nil {
		return nil, err
	}
	ip := clientIP(c.Request)
	if s.joins.blocked(ip, 10, s.now()) {
		return nil, errTooManyTries
	}
	validCode := func(state *State) bool {
		return subtle.ConstantTimeCompare([]byte(in.JoinCode), []byte(state.JoinCode)) == 1
	}
	name, err := cleanName(in.Name)
	if err != nil {
		return nil, err
	}
	if err := checkPassword(in.Password); err != nil {
		return nil, err
	}
	if in.Avatar < 0 || in.Avatar >= avatarCount {
		return nil, errBadRequest
	}
	var early error
	s.store.view(func(state *State) {
		if !validCode(state) {
			early = errJoinCode
		} else if state.byName(name) != nil {
			early = errNameTaken
		}
	})
	if early != nil {
		if early == errJoinCode {
			s.joins.add(ip, s.now())
		}
		return nil, early
	}
	s.joins.add(ip, s.now())
	password := s.hash(in.Password)
	account := &Account{ID: randomHex(12), Name: name, Avatar: in.Avatar, Status: statusPending, CreatedAt: s.now().UTC(), Password: password}
	token := s.newSession(account)
	err = s.store.update(func(state *State) error {
		if !validCode(state) { // The QR code may have been replaced meanwhile.
			return errJoinCode
		}
		if state.byName(name) != nil {
			return errNameTaken
		}
		pending := 0
		for _, other := range state.Accounts {
			if other.Status == statusPending {
				pending++
			}
		}
		if pending >= maxPending {
			return errQueueFull
		}
		state.Accounts = append(state.Accounts, account)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return object{"token": token, "account": viewOf(account)}, nil
}

func (s *Server) login(c *call) (any, error) {
	var in struct{ Name, Password string }
	if err := c.read(&in); err != nil {
		return nil, err
	}
	name := strings.Join(strings.Fields(in.Name), " ")
	if len(name) > 200 {
		return nil, errLogin
	}
	ip := clientIP(c.Request)
	pair := ip + "|" + nameKey(name)
	if s.logins.blocked(pair, 5, s.now()) || s.logins.blocked(ip, 30, s.now()) {
		return nil, errTooManyTries
	}
	// Count before the slow check, so parallel guesses cannot slip through.
	s.logins.add(pair, s.now())
	s.logins.add(ip, s.now())
	stored, id := s.dummy, ""
	s.store.view(func(state *State) {
		if account := state.byName(name); account != nil {
			stored, id = account.Password, account.ID
		}
	})
	if !s.verify(stored, in.Password) || id == "" {
		return nil, errLogin
	}
	var token string
	var view accountView
	err := s.store.update(func(state *State) error {
		account := state.byID(id)
		if account == nil || subtle.ConstantTimeCompare(account.Password.Hash, stored.Hash) != 1 {
			return errLogin
		}
		token = s.newSession(account)
		view = viewOf(account)
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.logins.reset(pair)
	return object{"token": token, "account": view}, nil
}

func (s *Server) me(c *call) (any, error) {
	result := object{"account": viewOf(c.account)}
	if c.account.Status == statusApproved {
		// The apps ignore deleted exercises in the files of everyone else.
		deleters := []string{}
		s.store.view(func(state *State) {
			result["roomId"] = state.RoomID
			for _, account := range state.Accounts {
				if account.Status == statusApproved && (account.Admin || account.MayDelete) {
					deleters = append(deleters, account.ID)
				}
			}
		})
		result["deleters"] = deleters
	}
	return result, nil
}

func (s *Server) logout(c *call) (any, error) {
	return object{"ok": true}, s.store.update(func(state *State) error {
		account := state.byID(c.account.ID)
		if account == nil {
			return nil
		}
		var rest []Session
		for _, session := range account.Sessions {
			if session.TokenHash != c.token {
				rest = append(rest, session)
			}
		}
		account.Sessions = rest
		return nil
	})
}

func (s *Server) changePassword(c *call) (any, error) {
	var in struct{ Old, New string }
	if err := c.read(&in); err != nil {
		return nil, err
	}
	if err := checkPassword(in.New); err != nil {
		return nil, err
	}
	key := "change|" + c.account.ID
	if s.logins.blocked(key, 5, s.now()) {
		return nil, errTooManyTries
	}
	s.logins.add(key, s.now())
	if !s.verify(c.account.Password, in.Old) {
		return nil, errLogin
	}
	token, err := s.setPassword(c.account.ID, in.New, c.account.Password.Hash)
	if err != nil {
		return nil, err
	}
	s.logins.reset(key)
	return object{"token": token}, nil
}

// setPassword ends every session of the account and returns one new token.
func (s *Server) setPassword(id, password string, expected []byte) (string, error) {
	hashed := s.hash(password)
	var token string
	err := s.store.update(func(state *State) error {
		account := state.byID(id)
		if account == nil {
			return errNotFound
		}
		if expected != nil && subtle.ConstantTimeCompare(account.Password.Hash, expected) != 1 {
			return errLogin
		}
		account.Password = hashed
		account.Sessions = nil
		if expected != nil {
			token = s.newSession(account)
		}
		return nil
	})
	return token, err
}

// uploadSlot names the file after the account, so nobody can write under another name.
func (s *Server) uploadSlot(c *call) (any, error) {
	var in struct{ Device string }
	if err := c.read(&in); err != nil {
		return nil, err
	}
	slot, err := s.drive.uploadSlot(c.Context(), c.account.ID, in.Device)
	if err != nil {
		return nil, err
	}
	return object{"uploadUrl": slot}, nil
}

// driveKey lets an approved account read the exercises. {refused} is the
// SHA-256 of a key that Google no longer accepts.
func (s *Server) driveKey(c *call) (any, error) {
	key, folder, left, err := s.drive.phoneKey(c.PathValue("refused"))
	if err != nil {
		return nil, err
	}
	return object{"driveKey": key, "folderId": folder, "validSeconds": int(left.Seconds())}, nil
}

func (s *Server) listAccounts(*call) (any, error) {
	accounts := []accountView{}
	s.store.view(func(state *State) {
		for _, account := range state.Accounts {
			accounts = append(accounts, viewOf(account))
		}
	})
	return object{"accounts": accounts}, nil
}

// changeAccount refuses the admin account, so Kayus cannot lock himself out.
func (s *Server) changeAccount(id string, fn func(*State, *Account)) error {
	return s.store.update(func(state *State) error {
		account := state.byID(id)
		if account == nil {
			return errNotFound
		}
		if account.Admin {
			return errAdminFixed
		}
		fn(state, account)
		return nil
	})
}

func (s *Server) setStatus(c *call) (any, error) {
	var in struct{ Status string }
	if err := c.read(&in); err != nil {
		return nil, err
	}
	if in.Status != statusApproved && in.Status != statusRejected && in.Status != statusRevoked {
		return nil, errBadRequest
	}
	var view accountView
	err := s.changeAccount(c.PathValue("id"), func(_ *State, account *Account) {
		account.Status = in.Status
		view = viewOf(account)
	})
	return object{"account": view}, err
}

func (s *Server) setDeleteRight(c *call) (any, error) {
	var in struct{ Allowed bool }
	if err := c.read(&in); err != nil {
		return nil, err
	}
	var view accountView
	err := s.changeAccount(c.PathValue("id"), func(_ *State, account *Account) {
		account.MayDelete = in.Allowed
		view = viewOf(account)
	})
	return object{"account": view}, err
}

func (s *Server) resetPassword(c *call) (any, error) {
	var in struct{ Password string }
	if err := c.read(&in); err != nil {
		return nil, err
	}
	if err := checkPassword(in.Password); err != nil {
		return nil, err
	}
	if c.PathValue("id") == c.account.ID {
		return nil, errAdminFixed // The own password needs the old one: /v1/me/password.
	}
	_, err := s.setPassword(c.PathValue("id"), in.Password, nil)
	return object{"ok": true}, err
}

func (s *Server) deleteAccount(c *call) (any, error) {
	err := s.changeAccount(c.PathValue("id"), func(state *State, account *Account) {
		var rest []*Account
		for _, other := range state.Accounts {
			if other != account {
				rest = append(rest, other)
			}
		}
		state.Accounts = rest
	})
	return object{"ok": true}, err
}

func (s *Server) joinInfo(*call) (any, error) {
	return object{"links": s.joinLinks()}, nil
}

// joinLinks returns the text for the QR code, one per network address. The part
// after # stays on the phone; the web server of the join page never receives it.
func (s *Server) joinLinks() []string {
	var code string
	s.store.view(func(state *State) { code = state.JoinCode })
	links := []string{}
	for _, address := range localAddresses() {
		links = append(links, joinPage+"#a="+net.JoinHostPort(address, s.port)+"&f="+s.fingerprint+"&c="+code)
	}
	return links
}

func (s *Server) rotateJoin(c *call) (any, error) {
	if err := s.store.update(func(state *State) error { state.JoinCode = randomHex(16); return nil }); err != nil {
		return nil, err
	}
	return s.joinInfo(c)
}

func localAddresses() []string {
	found := []string{}
	addresses, _ := net.InterfaceAddrs()
	for _, address := range addresses {
		if network, ok := address.(*net.IPNet); ok && network.IP.To4() != nil && network.IP.IsPrivate() {
			found = append(found, network.IP.String())
		}
	}
	return found
}
