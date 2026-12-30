// KGG practice server: accounts, approval and shared exercises on one computer
// inside the practice network. Standard library only.
package main

import (
	"crypto/tls"
	"flag"
	"fmt"
	"html"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const setupAddress = "127.0.0.1:8788"

func main() {
	base, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	dir := flag.String("data", filepath.Join(base, "KGG-Praxis"), "Datenordner")
	backups := flag.String("backup", "", "Ordner für Sicherungen (Standard: Unterordner backups)")
	address := flag.String("listen", ":8787", "Adresse im Praxis-Netz")
	resetAdmin := flag.Bool("reset-admin", false, "Verwaltungskonto löschen, danach neu einrichten")
	flag.Parse()
	if *backups == "" {
		*backups = filepath.Join(*dir, "backups")
	}
	// Binding first also stops a second copy from writing to the same data.
	setupListener, err := net.Listen("tcp4", setupAddress)
	if err != nil {
		log.Fatalf("Das Programm läuft schon oder %s ist belegt: %v", setupAddress, err)
	}
	store, err := openStore(*dir)
	if err != nil {
		log.Fatal(err)
	}
	if *resetAdmin {
		if err := store.update(func(state *State) error {
			var rest []*Account
			for _, account := range state.Accounts {
				if !account.Admin {
					rest = append(rest, account)
				}
			}
			state.Accounts = rest
			return nil
		}); err != nil {
			log.Fatal(err)
		}
	}
	certificate, fingerprint, err := loadCertificate(*dir)
	if err != nil {
		log.Fatal(err)
	}
	server := newServer(store, fingerprint)
	listener, err := net.Listen("tcp4", *address)
	if err != nil {
		log.Fatal(err)
	}

	go func() {
		for {
			if err := store.backup(*backups, time.Now()); err != nil {
				log.Printf("Sicherung fehlgeschlagen: %v", err)
			}
			time.Sleep(time.Hour)
		}
	}()
	go func() { log.Fatal(httpServer(server.setupRoutes()).Serve(setupListener)) }()

	fmt.Printf("KGG Praxis läuft. Adressen im WLAN: %v, Port: %s\n", localAddresses(), *address)
	fmt.Printf("Einrichtung an diesem Computer: http://%s\nDaten: %s\nSicherungen: %s\n", setupAddress, *dir, *backups)
	secure := httpServer(server.routes())
	secure.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{certificate}}
	log.Fatal(secure.ServeTLS(listener, "", ""))
}

func httpServer(handler http.Handler) *http.Server {
	return &http.Server{
		Handler: handler, ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout: 2 * time.Minute, WriteTimeout: 2 * time.Minute, IdleTimeout: time.Minute, MaxHeaderBytes: 16 << 10,
	}
}

// setupRoutes serves the first-start page. It listens on this computer only and
// refuses foreign Host and Origin headers, so websites cannot reach it.
func (s *Server) setupRoutes() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != setupAddress || (r.Method == http.MethodPost && r.Header.Get("Origin") != "http://"+setupAddress) {
			http.Error(w, "Nicht erlaubt", http.StatusForbidden)
			return
		}
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		message := ""
		if r.Method == http.MethodPost {
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
			message = s.createAdmin(r.PostFormValue("name"), r.PostFormValue("password"), r.PostFormValue("repeat"))
		}
		done := false
		s.store.view(func(state *State) { done = state.hasAdmin() })
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'")
		body := `<p>Das Programm läuft. Das Verwaltungskonto ist eingerichtet.</p>`
		if !done {
			body = `<p>Lege hier dein Verwaltungskonto an. Damit gibst du später Kollegen frei.</p>
<form method="post"><label>Name<input name="name" required minlength="2" maxlength="40"></label>
<label>Passwort (mindestens 8 Zeichen)<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
<label>Passwort wiederholen<input name="repeat" type="password" required minlength="8" autocomplete="new-password"></label>
<button>Konto anlegen</button></form>`
		}
		if message != "" {
			body = `<p role="alert"><strong>` + html.EscapeString(message) + `</strong></p>` + body
		}
		fmt.Fprintf(w, `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>KGG Praxis</title>
<style>body{font:18px system-ui;max-width:30rem;margin:3rem auto;padding:0 1rem}label{display:block;margin:1rem 0}input{display:block;width:100%%;box-sizing:border-box;font:inherit;padding:.5rem}button{font:inherit;padding:.6rem 1rem}</style>
<h1>KGG Praxis</h1>%s</html>`, body)
	})
}

func (s *Server) createAdmin(rawName, password, repeat string) string {
	name, err := cleanName(rawName)
	if err != nil {
		return "Der Name muss 2 bis 40 Zeichen haben."
	}
	if checkPassword(password) != nil {
		return "Das Passwort braucht mindestens 8 Zeichen."
	}
	if password != repeat {
		return "Die Passwörter sind nicht gleich."
	}
	hashed := s.hash(password)
	problem := ""
	err = s.store.update(func(state *State) error {
		if state.hasAdmin() {
			problem = "Es gibt schon ein Verwaltungskonto."
			return errAdminFixed
		}
		if state.byName(name) != nil {
			problem = "Dieser Name ist schon vergeben."
			return errNameTaken
		}
		state.Accounts = append(state.Accounts, &Account{
			ID: randomHex(12), Name: name, Status: statusApproved, Admin: true, CreatedAt: s.now().UTC(), Password: hashed,
		})
		return nil
	})
	if err != nil && problem == "" {
		log.Printf("Verwaltungskonto: %v", err)
		problem = "Das Konto konnte nicht gespeichert werden."
	}
	return problem
}
