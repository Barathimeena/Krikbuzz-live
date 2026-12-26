import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env['DATABASE_URL'];

export default defineConfig(
  databaseUrl
    ? {
        schema: './src/db/schema.ts',
        out: './drizzle',
        dialect: 'postgresql',
        schemaFilter: ['public'],
        dbCredentials: {
          url: databaseUrl,
        },
        verbose: true,
      }
    : (() => {
        const sqlHost = process.env['SQL_HOST'];
        const sqlPort = Number(process.env['SQL_PORT'] || 5432);
        const sqlDbName = process.env['SQL_DB_NAME'];
        const user = process.env['SQL_ADMIN_USER'];
        const password = process.env['SQL_ADMIN_PASSWORD'];

        if (!sqlHost) throw new Error('SQL_HOST must be set in environment variables.');
        if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
        if (!user) throw new Error('SQL_ADMIN_USER must be set in environment variables.');
        if (!password) throw new Error('SQL_ADMIN_PASSWORD must be set in environment variables.');

        const isUnixSocket = sqlHost.startsWith('/') || sqlHost.startsWith('\\\\');
        const isLocalTcpHost = sqlHost === 'localhost' || sqlHost === '127.0.0.1' || sqlHost === '::1';

        return {
          schema: './src/db/schema.ts',
          out: './drizzle',
          dialect: 'postgresql' as const,
          schemaFilter: ['public'],
          dbCredentials: {
            host: sqlHost,
            port: sqlPort,
            user,
            password,
            database: sqlDbName,
            // Unix sockets and local development do not require TLS.
            // Render and other remote TCP PostgreSQL hosts use TLS.
            ssl: isUnixSocket || isLocalTcpHost ? false : { rejectUnauthorized: false },
          },
          verbose: true,
        };
      })(),
);
