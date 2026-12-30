import './env.js';
import pg from 'pg';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const databaseUrl = process.env.DATABASE_URL;
const production = process.env.NODE_ENV === 'production';
const issuer = process.env.VD_AUTH_ISSUER;
const audience = process.env.VD_AUTH_AUDIENCE;
const jwks = process.env.VD_AUTH_JWKS_URL;
const publicOrigin = process.env.VD_APP_ORIGIN;
const identity = issuer && audience && jwks && publicOrigin
  ? { issuer, audience, jwks: new URL(jwks), origin: new URL(publicOrigin).origin }
  : undefined;

if ((!identity && (production || !['127.0.0.1', '::1'].includes(host))) ||
  (production && (!databaseUrl || !process.env.VD_STORAGE_DIR || identity?.jwks.protocol !== 'https:' ||
    !identity.origin.startsWith('https://') || !identity.issuer.startsWith('https://')))) {
  throw new Error('A implantação exige identidade corporativa, HTTPS, banco e armazenamento configurados.');
}

const server = buildApp({
  pool: databaseUrl ? new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 }) : null,
  identity,
  storage: resolve(process.env.VD_STORAGE_DIR || fileURLToPath(new URL('../../.local/objects/', import.meta.url))),
  staticRoot: fileURLToPath(new URL('../../frontend/dist/', import.meta.url)),
  logger: true
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void server.close(); });
}
server.listen({ port, host }).catch(async () => {
  server.log.error('Não foi possível iniciar a API.');
  await server.close();
  process.exit(1);
});
