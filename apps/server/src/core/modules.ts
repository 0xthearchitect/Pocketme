import type { FastifyInstance } from 'fastify';
import type { Edition } from './config.js';

export interface ModuleManifest {
  name: string;
  /** Edição mínima em que o módulo está disponível (docs/21_Edicoes.md). */
  edition: Edition;
  description: string;
  permissions: string[];
}

export interface AtlasModule {
  manifest: ModuleManifest;
  register: (app: FastifyInstance) => Promise<void> | void;
}

export function isModuleActive(manifest: ModuleManifest, edition: Edition): boolean {
  return manifest.edition === 'personal' || edition === 'business';
}
