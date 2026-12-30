import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler, requireUser } from './http.js';
import { auth } from './routes/auth.js';
import { checkins } from './routes/checkins.js';
import { goals } from './routes/goals.js';
import { habits } from './routes/habits.js';
import { medals } from './routes/medals.js';
import { quits } from './routes/quits.js';
import { repeats } from './routes/repeats.js';

export const app = express();

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  }),
);
app.use(cors({ origin: config.corsOrigins, allowedHeaders: ['Authorization', 'Content-Type'] }));
app.use(express.json({ limit: '20kb' }));

const api = Router();
api.get('/health', (_req, res) => void res.json({ ok: true }));
api.use(auth); // /api/auth/login is open; /api/me checks the token itself
api.use(requireUser); // everything below needs a signed-in user
api.use(habits, goals, quits, checkins, medals, repeats);
api.use((_req, res) => void res.status(404).json({ detail: 'Not found' }));

app.use('/api', api);

const distDir = [
  path.resolve(import.meta.dirname, '../../frontend/dist'),
  path.resolve(import.meta.dirname, '../../../frontend/dist'),
].find((p) => existsSync(path.join(p, 'index.html')));

if (distDir) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => void res.sendFile(path.join(distDir, 'index.html')));
}

app.use(errorHandler);
