// KGG practice server: accounts, approval and the key to the exercises in Google
// Drive, on one computer inside the practice network. Standard library only.
package main

import (
	"context"
	"crypto/tls"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"html"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

const setupAddress = "127.0.0.1:8788"

//go:embed qrcode.js
var qrcodeScript []byte // qrcode-generator 1.4.4, MIT, Kazuhiko Arase

//go:embed setup.js
var setupScript []byte

func main() {
	base, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	// A copy named KGG-Praxis-Probe.exe starts the trial without any typing.
	trial := flag.Bool("probe", strings.Contains(strings.ToLower(filepath.Base(os.Args[0])), "probe"), "Probelauf mit eigenem Datenordner und eigenem Ordner in Google Drive")
	dir := flag.String("data", "", "Datenordner (Standard: KGG-Praxis im Benutzerordner)")
	backups := flag.String("backup", "", "Ordner für Sicherungen (Standard: Unterordner backups)")
	address := flag.String("listen", ":8787", "Adresse im Praxis-Netz")
	resetAdmin := flag.Bool("reset-admin", false, "Verwaltungskonto löschen, danach neu einrichten")
	testGoogle := flag.String("test-google", "", "Nur für Tests: Ersatz für Google auf 127.0.0.1")
	flag.Parse()
	given := map[string]string{}
	flag.Visit(func(f *flag.Flag) { given[f.Name] = f.Value.String() })
	if *dir == "" {
		*dir = filepath.Join(base, "KGG-Praxis")
		if *trial {
			*dir += "-Probe"
		}
	}
	if *backups == "" {
		*backups = filepath.Join(*dir, "backups")
	}
	// The Windows program has no window, so messages also go to a file.
	if err := os.MkdirAll(*dir, 0o700); err != nil {
		log.Fatal(err)
	}
	if file, err := os.OpenFile(filepath.Join(*dir, "kgg-praxis.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(io.MultiWriter(file, os.Stderr))
	}
	// Binding first also stops a second copy from writing to the same data.
	setupListener, err := net.Listen("tcp4", setupAddress)
	if err != nil {
		openSetup() // A second double-click shows the page of the running program.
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
	drive, err := openDrive(*dir)
	if err != nil {
		log.Fatal(err)
	}
	if *trial {
		drive.folder += " PROBE"
	}
	if *testGoogle != "" {
		if err := drive.useTestGoogle(*testGoogle); err != nil {
			log.Fatal(err)
		}
	}
	certificate, fingerprint, err := loadCertificate(*dir)
	if err != nil {
		log.Fatal(err)
	}
	listener, err := net.Listen("tcp4", *address)
	if err != nil {
		log.Fatal(err)
	}
	_, port, _ := net.SplitHostPort(listener.Addr().String())
	server := newServer(store, drive, fingerprint, port)
	if *testGoogle == "" {
		name := "KGG-Praxis"
		if *trial {
			name += "-Probe"
		}
		server.autostart = newAutostart(name, startCommand(thisProgram(), given))
	}

	go func() {
		for {
			if err := store.backup(*backups, time.Now()); err != nil {
				log.Printf("Sicherung fehlgeschlagen: %v", err)
			} else if err := drive.backup(context.Background(), *backups, time.Now()); err != nil {
				log.Printf("Sicherung der Übungen fehlgeschlagen: %v", err)
			}
			time.Sleep(time.Hour)
		}
	}()
	go func() { log.Fatal(httpServer(server.setupRoutes()).Serve(setupListener)) }()

	log.Printf("KGG Praxis läuft. Adressen im WLAN: %v, Port: %s", localAddresses(), *address)
	log.Printf("Einrichtung an diesem Computer: http://%s, Daten: %s, Sicherungen: %s", setupAddress, *dir, *backups)
	if state := drive.status(); *testGoogle == "" && !(state.signedIn && state.reader) {
		openSetup() // Shows the open setup steps.
	}
	secure := httpServer(server.routes())
	secure.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{certificate}}
	log.Fatal(secure.ServeTLS(listener, "", ""))
}

func openSetup() {
	if runtime.GOOS == "windows" {
		exec.Command("rundll32", "url.dll,FileProtocolHandler", "http://"+setupAddress).Start()
	}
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
		if script := map[string][]byte{"/qrcode.js": qrcodeScript, "/setup.js": setupScript}[r.URL.Path]; script != nil && r.Method == http.MethodGet {
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Write(script)
			return
		}
		message := ""
		switch {
		case r.URL.Path == "/":
		case r.URL.Path == "/google/start" && r.Method == http.MethodGet:
			target, err := s.drive.signInURL()
			if err == nil {
				http.Redirect(w, r, target, http.StatusSeeOther)
				return
			}
			message = "Bitte zuerst die Datei von Google auswählen."
		case r.URL.Path == driveCallback && r.Method == http.MethodGet:
			if err := s.drive.finishSignIn(r.Context(), r.FormValue("state"), r.FormValue("code")); err != nil {
				message = err.Error()
			} else {
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}
		case r.URL.Path == "/google/client" && r.Method == http.MethodPost:
			if err := s.readDriveClient(w, r); err != nil {
				message = err.Error()
			} else {
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}
		case r.URL.Path == "/google/check" && r.Method == http.MethodPost:
			message = "Alles in Ordnung: Handys können lesen und ihre eigene Datei hochladen. Ändern und Löschen lehnt Google ab."
			if err := s.drive.check(r.Context()); err != nil {
				message = err.Error()
			}
		case r.URL.Path == "/autostart" && r.Method == http.MethodPost && s.autostart != nil:
			if err := s.autostart.set(r.PostFormValue("on") == "1"); err != nil {
				message = err.Error()
			} else {
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}
		default:
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == "/" && r.Method == http.MethodPost {
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
			message = s.createAdmin(r.PostFormValue("name"), r.PostFormValue("password"), r.PostFormValue("repeat"))
		}
		done := false
		s.store.view(func(state *State) { done = state.hasAdmin() })
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; form-action 'self'; frame-ancestors 'none'")
		body := s.driveSection() + s.autostartSection() + s.qrSection()
		if !done {
			body = `<p>Lege hier dein Verwaltungskonto an. Damit gibst du später Kollegen frei.</p>
<form method="post"><label>Name<input name="name" required minlength="2" maxlength="40"></label>
<label>Passwort<input name="password" type="password" required autocomplete="new-password"></label>
<label>Passwort wiederholen<input name="repeat" type="password" required autocomplete="new-password"></label>
<button>Konto anlegen</button></form>`
		}
		if message != "" {
			body = `<p role="alert"><strong>` + html.EscapeString(message) + `</strong></p>` + body
		}
		fmt.Fprintf(w, `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>KGG Praxis</title>
<style>body{font:18px system-ui;max-width:30rem;margin:3rem auto;padding:0 1rem}label{display:block;margin:1rem 0}input{display:block;width:100%%;box-sizing:border-box;font:inherit;padding:.5rem}button,select{font:inherit;padding:.6rem 1rem}#qr svg{display:block;width:100%%;height:auto}@media print{.screen{display:none}}</style>
<h1>KGG Praxis</h1>%s</html>`, body)
	})
}

func (s *Server) readDriveClient(w http.ResponseWriter, r *http.Request) error {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	file, _, err := r.FormFile("client")
	if err != nil {
		return errors.New("Bitte eine Datei auswählen.")
	}
	defer file.Close()
	raw, err := io.ReadAll(file)
	if err != nil {
		return err
	}
	return s.drive.setFile(r.Context(), raw)
}

func (s *Server) autostartSection() string {
	if s.autostart == nil {
		return ""
	}
	text, on, label := "Das Programm startet noch nicht von allein.", "1", "Mit Windows starten"
	if s.autostart.enabled() {
		text, on, label = "✓ Das Programm startet, sobald du dich an diesem Computer anmeldest.", "0", "Nicht mehr mit Windows starten"
	}
	return `<section class="screen"><h2>Automatischer Start</h2><p>` + text + `</p>
<form method="post" action="/autostart"><input type="hidden" name="on" value="` + on + `"><button>` + label + `</button></form></section>`
}

func (s *Server) driveSection() string {
	state := s.drive.status()
	if state.signedIn && state.reader {
		return `<section class="screen"><h2>Google Drive</h2><p>Verbunden mit <b>` + html.EscapeString(state.account) + `</b>. Die Übungen liegen im Ordner „` + html.EscapeString(s.drive.folder) + `“.</p>
<form method="post" action="/google/check"><button>Verbindung und Löschsperre prüfen</button></form><p><a href="/google/start">Neu anmelden</a></p></section>`
	}
	step := func(done bool, text string) string {
		if done {
			return "<li>✓ " + text + "</li>"
		}
		return "<li>" + text + "</li>"
	}
	text := `<section class="screen"><h2>Google Drive verbinden</h2><p>Die Anleitung steht in der Datei README.md. Gebraucht werden zwei Dateien von Google.</p><ol>` +
		step(state.client, "Datei der Desktop-App") + step(state.reader, "Datei des Dienstkontos (damit können die Handys nur lesen)") + step(state.signedIn, "Mit Google anmelden") + `</ol>`
	if !state.client || !state.reader {
		text += `<form method="post" action="/google/client" enctype="multipart/form-data"><label>Datei von Google auswählen<input name="client" type="file" accept=".json,application/json" required></label><button>Datei übernehmen</button></form>`
	}
	if state.client && !state.signedIn {
		text += `<p><a href="/google/start">Mit Google anmelden</a></p>`
	}
	return text + `</section>`
}

func (s *Server) createAdmin(rawName, password, repeat string) string {
	name, err := cleanName(rawName)
	if err != nil {
		return "Der Name muss 2 bis 40 Zeichen haben."
	}
	if checkPassword(password) != nil {
		return "Bitte ein Passwort eingeben."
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

func (s *Server) qrSection() string {
	links := s.joinLinks()
	if len(links) == 0 {
		return `<p>Das Programm läuft, findet aber kein Praxis-Netz. Bitte WLAN oder Netzwerkkabel prüfen und die Seite neu laden.</p>`
	}
	options := ""
	for _, link := range links {
		address, _, _ := strings.Cut(strings.TrimPrefix(link, joinPage+"#a="), "&")
		options += `<option value="` + html.EscapeString(link) + `">` + html.EscapeString(address) + `</option>`
	}
	return `<p class="screen">Das Programm läuft. Das Verwaltungskonto ist eingerichtet.</p>
<h2>Neu im Team? Hier scannen</h2><div id="qr"></div>
<p>Im Praxis-WLAN mit dem Handy scannen, App laden und Konto anlegen.</p>
<p class="screen"><label>Adresse dieses Computers<select id="link">` + options + `</select></label></p>
<p class="screen"><button id="print" type="button">QR-Code drucken</button></p>
<details class="screen"><summary>Das Handy findet den Computer nicht?</summary>
<p>Handy und Computer müssen im selben WLAN sein. Meist sperrt sonst die Windows-Firewall das Programm.</p>
<p>Öffne im Startmenü „App über die Windows-Firewall zulassen“, wähle „Einstellungen ändern“ und setze bei <b>` + html.EscapeString(strings.ToLower(filepath.Base(thisProgram()))) + `</b> den Haken unter „Privat“.</p></details>
<script src="/qrcode.js"></script><script src="/setup.js"></script>`
}
