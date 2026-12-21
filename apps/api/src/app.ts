import express, { type Express, type Request, type Response } from 'express';
import morgan from 'morgan';
import { toNodeHandler } from 'better-auth/node';
import type { HealthResponse } from '@footyprophet/shared';
import { auth } from './auth/index';
import { syncFixtures } from './jobs/syncFixtures';
import { scoreResults } from './jobs/scoreResults';
import meRouter from './routes/me';
import predictionsRouter from './routes/predictions';
import roundsRouter from './routes/rounds';
import leaderboardRouter from './routes/leaderboard';
import standingsRouter from './routes/standings';
import formRouter from './routes/form';

const app: Express = express();

// Better Auth handles its own body parsing, so it must come before express.json()
app.all(/^\/api\/auth/, toNodeHandler(auth) as express.RequestHandler);

app.use(morgan('tiny'));
app.use(express.json());

app.get('/api/health', (_req: Request, res: Response<HealthResponse>) => {
  res.json({ ok: true });
});

app.use('/api', roundsRouter);
app.use('/api', meRouter);
app.use('/api', predictionsRouter);
app.use('/api', leaderboardRouter);
app.use('/api', standingsRouter);
app.use('/api', formRouter);

function requireJobSecret(req: Request, res: Response): boolean {
  const secret = process.env.JOB_SECRET;
  if (!secret || req.headers['x-job-secret'] !== secret) {
    res.status(401).json({ ok: false, error: 'unauthorized' });
    return false;
  }
  return true;
}

function shortError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.slice(0, 200);
}

app.post('/api/jobs/sync-fixtures', async (req: Request, res: Response) => {
  if (!requireJobSecret(req, res)) return;
  try {
    const result = await syncFixtures();
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[sync-fixtures] error', err);
    res.status(500).json({ ok: false, error: shortError(err) });
  }
});

app.post('/api/jobs/score-results', async (req: Request, res: Response) => {
  if (!requireJobSecret(req, res)) return;
  try {
    const result = await scoreResults();
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[score-results] error', err);
    res.status(500).json({ ok: false, error: shortError(err) });
  }
});

export { app };
