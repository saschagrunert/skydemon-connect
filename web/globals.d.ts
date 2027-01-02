// The globals the page's scripts find beside the browser's own.

/** Of wasm_exec.js, Go's script that runs a program built for a browser. */
declare class Go {
  /** What the program gets as its arguments, its name first. */
  argv: string[];
  /** What the program's module imports. */
  readonly importObject: WebAssembly.Imports;
  /** Runs the program, done once its main returns. */
  run(instance: WebAssembly.Instance): Promise<void>;
}

// What Chrome and Edge have on a PC beside what TypeScript knows: the File
// System Access API.

type FolderMode = { mode: "read" | "readwrite" };

interface FileSystemHandle {
  queryPermission(descriptor: FolderMode): Promise<PermissionState>;
  requestPermission(descriptor: FolderMode): Promise<PermissionState>;
}

interface Window {
  showDirectoryPicker(
    options: FolderMode & { id: string; startIn: "documents" },
  ): Promise<FileSystemDirectoryHandle>;
}
