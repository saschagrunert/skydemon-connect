package fileio

import "io/fs"

// Windows' attributes of a file whose data isn't all on the disk, e.g.
// one OneDrive keeps in the cloud, which a read downloads first:
// FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_OPEN and
// FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.
const (
	attributeOffline            = 0x1000
	attributeRecallOnOpen       = 0x40000
	attributeRecallOnDataAccess = 0x400000
)

// InCloud reports whether the file of info, as a folder's listing or a
// Stat has it, keeps its data elsewhere, e.g. in OneDrive's cloud, so
// that reading it would download it first: never but on Windows.
func InCloud(info fs.FileInfo) bool {
	return fileAttributes(info)&
		(attributeOffline|attributeRecallOnOpen|attributeRecallOnDataAccess) != 0
}
