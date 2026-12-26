// Suzu Native Messaging accepts one message per invocation. It has no
// networking, browser profile access, logging, shell execution or autostart.
package main

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"time"
)

var origin string // pinned by the build to the unpacked extension's ID

// A popup question can now include one downscaled JPEG as well as the excerpt.
const maxBytes = 1024 * 1024

func receive(r io.Reader) ([]byte, error) {
	var size uint32
	if err := binary.Read(r, binary.LittleEndian, &size); err != nil {
		return nil, err
	}
	if size < 2 || size > maxBytes {
		return nil, io.ErrShortBuffer
	}
	msg := make([]byte, size)
	_, err := io.ReadFull(r, msg)
	return msg, err
}

func send(w io.Writer, msg []byte) error {
	if err := binary.Write(w, binary.LittleEndian, uint32(len(msg))); err != nil {
		return err
	}
	_, err := w.Write(msg)
	return err
}

func relay(timeout *time.Timer) []byte {
	location, err := os.Executable()
	if err != nil {
		return nil
	}
	session, err := os.ReadFile(filepath.Join(filepath.Dir(location), "session"))
	if err != nil || len(session) != 64 {
		return nil
	}
	for _, c := range session {
		if !(c >= 'a' && c <= 'f' || c >= '0' && c <= '9') {
			return nil
		}
	}
	data, err := receive(os.Stdin)
	if err != nil || !json.Valid(data) {
		return nil
	}
	socket, err := connect(string(session[:32]))
	if err != nil {
		return nil
	}
	defer socket.Close()
	if send(socket, append(session[32:], data...)) != nil {
		return nil
	}
	var command struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(data, &command) == nil && command.Type == "listen" {
		// A read-only wake-up port lives exactly as long as both peers.
		// Chrome closes stdin when the extension unloads.
		timeout.Stop()
		go func() {
			var end [1]byte
			os.Stdin.Read(end[:])
			socket.Close()
		}()
		for {
			reply, err := receive(socket)
			if err != nil || !json.Valid(reply) || send(os.Stdout, reply) != nil {
				return []byte{}
			}
		}
	}
	reply, err := receive(socket)
	if err != nil || !json.Valid(reply) {
		return nil
	}
	return reply
}

func main() {
	if origin == "" || len(os.Args) < 2 || os.Args[1] != origin {
		return
	}
	timeout := time.AfterFunc(12*time.Second, func() { os.Exit(1) })
	reply := relay(timeout)
	if reply != nil && len(reply) == 0 {
		return
	}
	if reply == nil {
		reply = []byte(`{"ok":false,"code":"unlinked"}`)
	}
	send(os.Stdout, reply)
}
