// Gera src/core/migrations-embedded.ts a partir de migrations/*.sql.
// Necessário para o binário sidecar (bun --compile), que não transporta a pasta.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'migrations');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

const entries = files.map((file) => {
  const version = file.replace(/\.sql$/, '');
  const sql = fs.readFileSync(path.join(dir, file), 'utf8');
  return `  {\n    version: ${JSON.stringify(version)},\n    sql: ${JSON.stringify(sql)},\n  },`;
});

const out = `// GERADO por scripts/embed-migrations.mjs — não editar à mão.
// Fonte de verdade: migrations/*.sql. Regenerar: npm run embed-migrations.
export interface EmbeddedMigration {
  version: string;
  sql: string;
}

export const EMBEDDED_MIGRATIONS: EmbeddedMigration[] = [
${entries.join('\n')}
];
`;

fs.writeFileSync(path.join(root, 'src', 'core', 'migrations-embedded.ts'), out);
console.log(`migrations-embedded.ts: ${files.length} migrações embebidas`);
