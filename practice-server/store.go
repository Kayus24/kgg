package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	statusPending  = "pending"
	statusApproved = "approved"
	statusRejected = "rejected"
	statusRevoked  = "revoked"

	sessionLifetime  = 180 * 24 * time.Hour
	maxSessions      = 10
	maxPending       = 50
	keepBackups      = 14
	stateFile        = "state.json"
	certFile         = "cert.pem"
	keyFile          = "key.pem"
	backupNameLayout = "2006-01-02"
)

// Tests lower this; the shipped value makes guessing slow.
var passwordRounds = 600_000

type Password struct {
	Salt   []byte `json:"salt"`
	Hash   []byte `json:"hash"`
	Rounds int    `json:"rounds"`
}

type Session struct {
	TokenHash string    `json:"tokenHash"`
	Expires   time.Time `json:"expires"`
}

type Account struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Avatar    int       `json:"avatar"`
	Status    string    `json:"status"`
	Admin     bool      `json:"admin"`
	MayDelete bool      `json:"mayDelete,omitempty"` // Deleting an exercise counts for everyone.
	CreatedAt time.Time `json:"createdAt"`
	Password  Password  `json:"password"`
	Sessions  []Session `json:"sessions"`
}

type State struct {
	Version  int        `json:"version"`
	RoomID   string     `json:"roomId"`
	JoinCode string     `json:"joinCode"`
	Accounts []*Account `json:"accounts"`
}

func (s *State) byID(id string) *Account {
	for _, account := range s.Accounts {
		if account.ID == id {
			return account
		}
	}
	return nil
}

func (s *State) byName(name string) *Account {
	key := nameKey(name)
	for _, account := range s.Accounts {
		if nameKey(account.Name) == key {
			return account
		}
	}
	return nil
}

func (s *State) hasAdmin() bool {
	for _, account := range s.Accounts {
		if account.Admin {
			return true
		}
	}
	return false
}

func nameKey(name string) string { return strings.ToLower(name) }

func randomHex(bytes int) string {
	buffer := make([]byte, bytes)
	rand.Read(buffer) // crypto/rand.Read never returns an error.
	return hex.EncodeToString(buffer)
}

func hashPassword(password string) Password {
	salt := make([]byte, 16)
	rand.Read(salt)
	return Password{Salt: salt, Hash: derive(password, salt, passwordRounds), Rounds: passwordRounds}
}

func derive(password string, salt []byte, rounds int) []byte {
	hash, err := pbkdf2.Key(sha256.New, password, salt, rounds, 32)
	if err != nil {
		panic(err)
	}
	return hash
}

func (p Password) matches(password string) bool {
	return subtle.ConstantTimeCompare(derive(password, p.Salt, p.Rounds), p.Hash) == 1
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// Store keeps the whole state in memory and replaces state.json atomically on
// every change. Exercises are not here, they live in Google Drive.
type Store struct {
	mu    sync.RWMutex
	dir   string
	state *State
}

func openStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	store := &Store{dir: dir}
	raw, err := os.ReadFile(filepath.Join(dir, stateFile))
	if errors.Is(err, os.ErrNotExist) {
		// A certificate without state means state.json was lost, not a first start.
		if _, certErr := os.Stat(filepath.Join(dir, certFile)); certErr == nil {
			return nil, fmt.Errorf("%s fehlt, bitte aus einer Sicherung wiederherstellen", stateFile)
		}
		store.state = &State{Version: 1, RoomID: "praxis-" + randomHex(8), JoinCode: randomHex(16)}
		return store, store.save(store.state)
	}
	if err != nil {
		return nil, err
	}
	state := &State{}
	if err := json.Unmarshal(raw, state); err != nil || state.Version != 1 || state.RoomID == "" || state.JoinCode == "" {
		return nil, fmt.Errorf("%s ist beschädigt, bitte aus einer Sicherung wiederherstellen", stateFile)
	}
	store.state = state
	return store, nil
}

func writeAtomic(path string, data []byte) error {
	temporary, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(temporary.Name())
	_, err = temporary.Write(data)
	if err == nil {
		err = temporary.Sync()
	}
	if closeErr := temporary.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(temporary.Name(), path)
}

func (s *Store) save(state *State) error {
	raw, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(s.dir, stateFile), raw)
}

// view must not retain or modify the state.
func (s *Store) view(fn func(*State)) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	fn(s.state)
}

// update works on a copy, so a refused or unsaved change leaves nothing behind.
func (s *Store) update(fn func(*State) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	raw, err := json.Marshal(s.state)
	if err != nil {
		return err
	}
	next := &State{}
	if err := json.Unmarshal(raw, next); err != nil {
		return err
	}
	if err := fn(next); err != nil {
		return err
	}
	if err := s.save(next); err != nil {
		return err
	}
	s.state = next
	return nil
}

// backup writes one complete, dated copy per day and keeps the newest 14.
func (s *Store) backup(target string, now time.Time) error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if err := os.MkdirAll(target, 0o700); err != nil {
		return err
	}
	final := filepath.Join(target, now.Format(backupNameLayout))
	if _, err := os.Stat(final); err == nil {
		return nil
	}
	temporary, err := os.MkdirTemp(target, ".tmp-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temporary)
	names := []string{stateFile, certFile, keyFile}
	if _, err := os.Stat(filepath.Join(s.dir, driveFile)); err == nil {
		names = append(names, driveFile)
	}
	for _, name := range names {
		raw, err := os.ReadFile(filepath.Join(s.dir, name))
		if err != nil {
			return err
		}
		if err := writeAtomic(filepath.Join(temporary, name), raw); err != nil {
			return err
		}
	}
	if err := os.Rename(temporary, final); err != nil {
		return err
	}
	entries, err := os.ReadDir(target)
	if err != nil {
		return err
	}
	var dated []string
	for _, entry := range entries {
		if _, err := time.Parse(backupNameLayout, entry.Name()); err == nil && entry.IsDir() {
			dated = append(dated, entry.Name())
		}
	}
	for len(dated) > keepBackups { // os.ReadDir sorts by name, so oldest first.
		if err := os.RemoveAll(filepath.Join(target, dated[0])); err != nil {
			return err
		}
		dated = dated[1:]
	}
	return nil
}

// loadCertificate creates the self-signed certificate once. The app trusts it
// through the fingerprint in the QR code, not through a public authority.
func loadCertificate(dir string) (tls.Certificate, string, error) {
	certPath, keyPath := filepath.Join(dir, certFile), filepath.Join(dir, keyFile)
	_, certErr := os.Stat(certPath)
	_, keyErr := os.Stat(keyPath)
	if errors.Is(certErr, os.ErrNotExist) && errors.Is(keyErr, os.ErrNotExist) {
		if err := createCertificate(certPath, keyPath); err != nil {
			return tls.Certificate{}, "", err
		}
	}
	certificate, err := tls.LoadX509KeyPair(certPath, keyPath)
	if err != nil {
		return certificate, "", err
	}
	sum := sha256.Sum256(certificate.Certificate[0])
	return certificate, hex.EncodeToString(sum[:]), nil
}

func createCertificate(certPath, keyPath string) error {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	if err != nil {
		return err
	}
	template := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "KGG Praxis"},
		DNSNames:     []string{"kgg-praxis.local"},
		NotBefore:    time.Now().Add(-24 * time.Hour),
		NotAfter:     time.Now().AddDate(20, 0, 0),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return err
	}
	keyDER, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return err
	}
	if err := writeAtomic(keyPath, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: keyDER})); err != nil {
		return err
	}
	return writeAtomic(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}
