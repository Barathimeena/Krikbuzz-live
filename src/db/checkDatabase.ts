import 'dotenv/config';
import { closePool, pool, validateDatabaseSchema } from './index.ts';

if (!process.env['DATABASE_URL']?.trim()) {
  const requiredRuntimeVariables = [
    'SQL_HOST',
    'SQL_DB_NAME',
    'SQL_USER',
    'SQL_PASSWORD',
  ] as const;

  for (const name of requiredRuntimeVariables) {
    if (!process.env[name]?.trim()) {
      throw new Error(`${name} must be set in environment variables.`);
    }
  }
}

try {
  await pool.query('SELECT 1');
  await validateDatabaseSchema();
  console.log('Database connection succeeded and the required schema is present.');
} finally {
  await closePool();
}
