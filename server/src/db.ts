import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: config.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  max: 12,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => console.error('Unexpected PostgreSQL pool error:', err));

export async function writeAudit(
  clientOrPool: pg.Pool | pg.PoolClient,
  entry: {
    actorUserId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    status?: string;
    severity?: 'info' | 'warning' | 'error';
    meta?: Record<string, unknown>;
  },
) {
  await clientOrPool.query(
    `INSERT INTO audit_events (actor_user_id, action, entity_type, entity_id, status, severity, meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      entry.actorUserId ?? null,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      entry.status ?? 'ok',
      entry.severity ?? 'info',
      JSON.stringify(entry.meta ?? {}),
    ],
  );
}
