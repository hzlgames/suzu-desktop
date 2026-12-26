// One observation of visible window geometry. No screenshots, keystrokes,
// network, persistence or elevated rights. Only the foreground title is read.
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

var user = syscall.NewLazyDLL("user32.dll")
var kernel = syscall.NewLazyDLL("kernel32.dll")
var getPID = user.NewProc("GetWindowThreadProcessId")
var getName = kernel.NewProc("QueryFullProcessImageNameW")

func application(handle uintptr) string {
	var pid uint32
	getPID.Call(handle, uintptr(unsafe.Pointer(&pid)))
	process, err := syscall.OpenProcess(0x1000, false, pid)
	if err != nil {
		return ""
	}
	defer syscall.CloseHandle(process)
	var buffer [2048]uint16
	length := uint32(len(buffer))
	ok, _, _ := getName.Call(uintptr(process), 0, uintptr(unsafe.Pointer(&buffer[0])), uintptr(unsafe.Pointer(&length)))
	if ok == 0 {
		return ""
	}
	return filepath.Base(syscall.UTF16ToString(buffer[:length]))
}

type Rect struct{ Left, Top, Right, Bottom int32 }

func main() {
	user.NewProc("SetProcessDPIAware").Call()
	front, _, _ := user.NewProc("GetForegroundWindow").Call()
	id := application(front)
	var title [512]uint16
	user.NewProc("GetWindowTextW").Call(front, uintptr(unsafe.Pointer(&title[0])), uintptr(len(title)))
	visible := user.NewProc("IsWindowVisible")
	bounds := user.NewProc("GetWindowRect")
	minimized := user.NewProc("IsIconic")
	windows := []map[string]any{}
	callback := syscall.NewCallback(func(h, param uintptr) uintptr {
		if len(windows) >= 180 {
			return 0
		}
		a, _, _ := visible.Call(h)
		b, _, _ := minimized.Call(h)
		if a == 0 || b != 0 {
			return 1
		}
		var r Rect
		ok, _, _ := bounds.Call(h, uintptr(unsafe.Pointer(&r)))
		if ok == 0 || r.Right-r.Left < 2 || r.Bottom-r.Top < 2 {
			return 1
		}
		name := ""
		if h == front {
			name = syscall.UTF16ToString(title[:])
		}
		windows = append(windows, map[string]any{"id": application(h), "window": h, "front": h == front, "title": name, "layer": 0,
			"x": r.Left, "y": r.Top, "width": r.Right - r.Left, "height": r.Bottom - r.Top})
		return 1
	})
	user.NewProc("EnumWindows").Call(callback, 0)
	json.NewEncoder(os.Stdout).Encode(map[string]any{"id": id, "name": id, "secure": false, "windows": windows})
}
