// Command run serves the Google stand-in for client_test.py and ui_test.cjs.
package main

import (
	"log"
	"net/http"
	"os"

	"kgg/practice-server/fakegoogle"
)

func main() { log.Fatal(http.ListenAndServe(os.Args[1], fakegoogle.New())) }
