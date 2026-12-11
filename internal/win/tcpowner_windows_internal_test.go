//go:build windows

package win

import (
	"encoding/binary"
	"errors"
	"net"
	"net/netip"
	"os"
	"testing"
	"time"
)

// A connection of this process is of it and its own session; one that isn't
// there is ErrNoConnection.
func TestConnSession(t *testing.T) {
	t.Parallel()

	own, err := ProcessIDSession(uint32(os.Getpid()))
	if err != nil {
		t.Fatal(err)
	}

	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = listener.Close() }()

	c, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = c.Close() }()

	server, err := listener.Accept()
	if err != nil {
		t.Fatal(err)
	}

	defer func() { _ = server.Close() }()

	local := server.LocalAddr().(*net.TCPAddr).AddrPort()   //nolint:forcetypeassert // TCP
	remote := server.RemoteAddr().(*net.TCPAddr).AddrPort() //nolint:forcetypeassert // TCP

	pid, session, err := ConnSession(local, remote)
	if err != nil || session != own || int(pid) != os.Getpid() {
		t.Errorf("process %d, session %d, %v; want %d", pid, session, err, own)
	}

	_, _, err = ConnSession(local, netip.AddrPortFrom(remote.Addr(), 1))
	if !errors.Is(err, ErrNoConnection) {
		t.Errorf("no connection: %v", err)
	}
}

// The process list, as listSession reads it, holds this process in its
// session, and the System process, PID 4, in session 0: the offsets are
// Windows'.
func TestProcessList(t *testing.T) {
	t.Parallel()

	own, err := ProcessIDSession(uint32(os.Getpid()))
	if err != nil {
		t.Fatal(err)
	}

	buf, list, err := processList(nil)
	if err != nil {
		t.Fatal(err)
	}

	session, err := listSession(list, uint32(os.Getpid()))
	if err != nil || session != own {
		t.Errorf("own session %d, %v; want %d", session, err, own)
	}

	const systemPID = 4

	session, err = listSession(list, systemPID)
	if err != nil || session != 0 {
		t.Errorf("System's session %d, %v", session, err)
	}

	// Asked again in the same buffer.
	again, _, err := processList(buf)
	if err != nil || &again[0] != &buf[0] {
		t.Errorf("not asked again in its buffer: %v", err)
	}

	// Kept, also for a process not in it: asked anew.
	var p procList

	for range 2 {
		session, err = p.session(uint32(os.Getpid()))
		if err != nil || session != own {
			t.Errorf("kept list: own session %d, %v", session, err)
		}
	}

	_, err = p.session(1)
	if !errors.Is(err, ErrNoProcess) {
		t.Errorf("a process not there: %v", err)
	}

	// A list kept, still fresh, without this process, e.g. one started
	// since: asked anew at once.
	stale := make([]byte, procMinLen)
	binary.LittleEndian.PutUint64(stale[procPIDAt:], 1)

	p = procList{list: stale, at: time.Now()}

	session, err = p.session(uint32(os.Getpid()))
	if err != nil || session != own {
		t.Errorf("not asked anew: own session %d, %v", session, err)
	}
}
