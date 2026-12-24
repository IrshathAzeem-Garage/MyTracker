import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from './config.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const createToken = (userId: string) =>
  jwt.sign({}, config.JWT_SECRET, { subject: userId, expiresIn: '7d', algorithm: 'HS256' });

/** Rejects the request unless it has a valid token. Sets res.locals.userId. */
export const requireUser: RequestHandler = (req, res, next) => {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  try {
    const payload = jwt.verify(token ?? '', config.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || !payload.sub) throw new Error('bad token');
    res.locals.userId = payload.sub;
    next();
  } catch {
    next(new HttpError(401, 'Please sign in again'));
  }
};

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) throw new HttpError(422, result.error.issues[0].message);
  return result.data;
}

export const id = (req: Request, name = 'id') => parse(z.uuid('Invalid id'), req.params[name]);

export function found<T>(row: T | undefined): T {
  if (!row) throw new HttpError(404, 'Not found');
  return row;
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) return void res.status(error.status).json({ detail: error.message });
  if (error?.type === 'entity.parse.failed') return void res.status(400).json({ detail: 'Invalid JSON' });
  console.error(error);
  res.status(500).json({ detail: 'Something went wrong' });
};
