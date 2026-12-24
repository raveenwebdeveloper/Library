import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1).default('postgresql://postgres:postgres@localhost:5432/library_mgmt'),
  DATABASE_SSL: z.enum(['true', 'false']).default('false'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  DAILY_FINE_PAISE: z.coerce.number().int().min(0).default(1000),
  MAX_LOANS_PER_STUDENT: z.coerce.number().int().min(1).max(20).default(3),
  LOAN_DURATION_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  CORS_ORIGINS: z.string().default('http://localhost:5174,http://127.0.0.1:5174'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const config = parsed.data;
export const allowedOrigins = config.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
