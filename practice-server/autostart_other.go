//go:build !windows

package main

func newAutostart(name, command string) autostart { return nil }
