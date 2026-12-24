import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { allowedOrigins, config } from './config.js';
import { router } from './routes.js';

const app = express();

app.use(helmet());
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

app.use('/api', router);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Library API error:', err);
  return res.status(500).json({ error: 'internal_server_error' });
});

app.listen(config.PORT, () => {
  console.log(`Library API running on http://localhost:${config.PORT}`);
});
