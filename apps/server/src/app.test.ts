import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';

describe('/api/health', () => {
  it('répond 200 avec un statut ok', async () => {
    const res = await createApp().request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('répond 404 sur une route inconnue', async () => {
    const res = await createApp().request('/api/inconnue');
    expect(res.status).toBe(404);
  });
});
