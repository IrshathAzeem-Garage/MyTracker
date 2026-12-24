import 'dotenv/config';
import { z } from 'zod';

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    DATABASE_CA_CERT: z.string().optional(),
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    PORT: z.coerce.number().int().default(8000),
  })
  .parse(process.env);

export const config = {
  ...env,
  corsOrigins: env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
};
