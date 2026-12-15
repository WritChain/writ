// Ends a program by letting it run out of things to do. process.exit() right after a fetch breaks on Windows with Node.js 24 (it prints an
// assertion and the exit code is 127), and fetch by itself keeps its sockets, and the program, alive for some seconds more.
export async function end(code = 0) {
  process.exitCode = code; setTimeout(() => process.exit(code), 3_000).unref();
  try { await globalThis[Symbol.for('undici.globalDispatcher.1')]?.destroy(); } catch { /* nothing was open */ }
}
