// Gera src/core/web-embedded.ts a partir de apps/web/dist.
// Mesma razão que o embed-migrations.mjs: o binário sidecar (bun --compile) não
// transporta pastas, e sem isto o acesso pelo browser não teria nada para
// servir na app compilada — só a correr do repositório.
//
// Corre DEPOIS do build da web (ver build:desktop no package.json da raiz). Se
// o dist não existir, escreve um bundle vazio em vez de rebentar: o servidor
// continua a compilar e a funcionar, só sem cliente web (o toggle das
// definições fica sem nada para servir, e responde 404 como se estivesse off).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, '..', 'web', 'dist');

/** Todos os ficheiros do dist, em caminhos relativos com barras `/`. */
function walk(dir, base = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

let files = [];
try {
  files = walk(dist).sort();
} catch {
  console.warn('embed-web: apps/web/dist não existe — bundle vazio. Corre `npm run build -w @pocketme/web` primeiro.');
}

let bytes = 0;
const entries = files.map((rel) => {
  const buf = fs.readFileSync(path.join(dist, rel));
  bytes += buf.length;
  return `  ${JSON.stringify(rel)}: ${JSON.stringify(buf.toString('base64'))},`;
});

const out = `// GERADO por scripts/embed-web.mjs — não editar à mão.
// Fonte de verdade: apps/web/dist. Regenerar: npm run embed-web (ou build:desktop).
// Caminho relativo dentro do bundle → conteúdo do ficheiro em base64.
export const EMBEDDED_WEB: Record<string, string> = {
${entries.join('\n')}
};
`;

fs.writeFileSync(path.join(root, 'src', 'core', 'web-embedded.ts'), out);
console.log(`web-embedded.ts: ${files.length} ficheiros embebidos (${(bytes / 1024).toFixed(0)} KB)`);
