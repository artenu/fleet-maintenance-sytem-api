/**
 * Writes the OpenAPI contract to ./openapi.json for the frontend
 * (e.g. `npx openapi-typescript ../be-fleet-management-system/openapi.json -o src/types/api-schema.ts`).
 *   npm run openapi:export
 */
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { configureApp } from '../app.setup.js';
import { buildOpenApiDocument } from '../swagger.js';

const app = await NestFactory.create(AppModule, { logger: false });
configureApp(app);
await app.init();
const document = buildOpenApiDocument(app);
writeFileSync('openapi.json', JSON.stringify(document, null, 2) + '\n');
await app.close();
console.log(`✔ openapi.json (${Object.keys(document.paths).length} paths)`);
