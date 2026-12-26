package main

import (
	"io"
	"os"
)

func connect(id string) (io.ReadWriteCloser, error) {
	return os.OpenFile(`\\.\pipe\suzu-`+id, os.O_RDWR, 0)
}
