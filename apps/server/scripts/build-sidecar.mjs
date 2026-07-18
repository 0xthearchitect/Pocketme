// Compila o sidecar (bun --compile) com o nome de ficheiro que o Tauri
// espera para o externalBin "pocketme-server": <nome>-<target-triple>[.exe].
// O triple vem de `rustc -vV` (o mesmo host que o Tauri vai usar para
// resolver o sidecar), não de process.platform — assim funciona igual em
// Linux, Windows e macOS sem lógica condicional por SO no package.json.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function rustHostTriple() {
  let out;
  try {
    out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
  } catch (err) {
    throw new Error(
      'Não foi possível correr "rustc -vV" — o toolchain do Rust (necessário para o Tauri) está instalado e no PATH?',
      { cause: err },
    );
  }
  const line = out.split('\n').find((l) => l.startsWith('host:'));
  if (!line) {
    throw new Error('"rustc -vV" não devolveu uma linha "host:" — output inesperado.');
  }
  return line.slice('host:'.length).trim();
}

// Mapeia o target triple do Rust para o valor --target do `bun build --compile`.
// https://bun.com/docs/bundler/executables#cross-compiling
const BUN_TARGET_BY_RUST_TRIPLE = {
  'x86_64-unknown-linux-gnu': 'bun-linux-x64',
  'aarch64-unknown-linux-gnu': 'bun-linux-arm64',
  'x86_64-pc-windows-msvc': 'bun-windows-x64',
  'x86_64-apple-darwin': 'bun-darwin-x64',
  'aarch64-apple-darwin': 'bun-darwin-arm64',
};

const triple = rustHostTriple();
const bunTarget = BUN_TARGET_BY_RUST_TRIPLE[triple];
if (!bunTarget) {
  throw new Error(
    `Target Rust "${triple}" sem mapeamento para um alvo do Bun em BUN_TARGET_BY_RUST_TRIPLE (scripts/build-sidecar.mjs) — adiciona-o.`,
  );
}

const exeSuffix = triple.includes('windows') ? '.exe' : '';
const outfile = path.join(
  root,
  '..',
  'desktop',
  'src-tauri',
  'binaries',
  `pocketme-server-${triple}${exeSuffix}`,
);

execFileSync(
  'bun',
  ['build', 'src/main.ts', '--compile', `--target=${bunTarget}`, '--outfile', outfile],
  { cwd: root, stdio: 'inherit' },
);
