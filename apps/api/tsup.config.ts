import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: 'esm',
  target: 'node22',
  clean: true,
  noExternal: ['@smart-home/shared'], // workspace package ships TS source
});
