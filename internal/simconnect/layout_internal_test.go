package simconnect

import (
	"slices"
	"testing"
)

// The offsets and sizes the messages are read at are those of
// SimConnect.h's structs, of DWORDs only, packed: each field's offset is
// 4 bytes a field before it.
func TestRecvLayout(t *testing.T) {
	t.Parallel()

	recv := []string{"dwSize", "dwVersion", "dwID"}
	exception := append(slices.Clone(recv), "dwException", "dwSendID", "dwIndex", "end")
	event := append(slices.Clone(recv), "uGroupID", "uEventID", "dwData", "end")
	data := append(slices.Clone(recv), "dwRequestID", "dwObjectID", "dwDefineID", "dwFlags",
		"dwentrynumber", "dwoutof", "dwDefineCount", "dwData")
	list := append(slices.Clone(recv), "dwRequestID", "dwArraySize", "dwEntryNumber",
		"dwOutOf", "rgData")

	offsetOf := func(fields []string, name string) int {
		i := slices.Index(fields, name)
		if i < 0 {
			t.Fatalf("no %s", name)
		}

		const dword = 4

		return i * dword
	}

	for _, tc := range []struct {
		name      string
		got, want int
	}{
		{"recvHeaderSize", recvHeaderSize, offsetOf(exception, "dwException")},
		{"recvIDOffset", recvIDOffset, offsetOf(recv, "dwID")},
		{"exceptionMinSize", exceptionMinSize, offsetOf(exception, "dwSendID")},
		{"sendIDOffset", sendIDOffset, offsetOf(exception, "dwSendID")},
		{"indexOffset", indexOffset, offsetOf(exception, "dwIndex")},
		{"exceptionFullSize", exceptionFullSize, offsetOf(exception, "end")},
		{"eventIDOffset", eventIDOffset, offsetOf(event, "uEventID")},
		{"eventDataOffset", eventDataOffset, offsetOf(event, "dwData")},
		{"eventMinSize", eventMinSize, offsetOf(event, "end")},
		{"requestIDOffset", requestIDOffset, offsetOf(data, "dwRequestID")},
		{"defineIDOffset", defineIDOffset, offsetOf(data, "dwDefineID")},
		{"defineCountOffset", defineCountOffset, offsetOf(data, "dwDefineCount")},
		{"dataOffset", dataOffset, offsetOf(data, "dwData")},
		{"listRequestOffset", listRequestOffset, offsetOf(list, "dwRequestID")},
		{"listSizeOffset", listSizeOffset, offsetOf(list, "dwArraySize")},
		{"listEntryOffset", listEntryOffset, offsetOf(list, "dwEntryNumber")},
		{"listOutOfOffset", listOutOfOffset, offsetOf(list, "dwOutOf")},
		{"listDataOffset", listDataOffset, offsetOf(list, "rgData")},
	} {
		if tc.got != tc.want {
			t.Errorf("%s %d, SimConnect.h's %d", tc.name, tc.got, tc.want)
		}
	}
}
