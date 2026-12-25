// The Vercel function every dynamic route goes to (see vercel.json).
import { getCache, waitUntil } from '@vercel/functions';
import { createApp } from '../src/app.mjs';
import { readConfig } from '../src/config.mjs';
import { pgDb } from '../src/db.mjs';
import { createStops } from '../src/stops.mjs';

let app;
export default {
  fetch(request) {
    app ||= createApp({ db: pgDb(process.env.DATABASE_URL), config: readConfig(), later: waitUntil, stops: createStops({ cache: getCache({ namespace: 'golden-hour' }), later: waitUntil }) });
    return app(request);
  },
};
