package main

import (
	"io"
	"net"
	"time"
)

func connect(id string) (io.ReadWriteCloser, error) {
	return net.DialTimeout("unix", "/tmp/suzu-"+id+"/reader", 2*time.Second)
}
