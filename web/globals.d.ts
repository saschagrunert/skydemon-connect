// The globals the page's scripts find beside the browser's own.

/** Of wasm_exec.js, Go's script that runs a program built for a browser. */
declare class Go {
  /** What the program's module imports. */
  readonly importObject: WebAssembly.Imports;
  /** Runs the program, done once its main returns. */
  run(instance: WebAssembly.Instance): Promise<void>;
}
