import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { startReminders } from './reminders.js';
import { startPeriodicFoodWorker } from './periodic-food.js';
import { codexServer } from './codex-server.js';
import { createApplication } from './app.js';
import { startAudioArchiveWorker } from './audio-archive.js';
import { resolve } from 'node:path';
process.env.NODE_ENV ??= 'production';
const publicDir = process.env.NODE_ENV === 'production'
  ? fileURLToPath(new URL('../dist/web/', import.meta.url)) : undefined;
if (publicDir) await access(resolve(publicDir, 'index.html'));
const { app, db, photoStorage, periodicFood, extractionQueue } = await createApplication({ publicDir });
codexServer.start().catch(() => {}); // Background retries keep the app available during Codex outages.
const stopAudioArchive = startAudioArchiveWorker(resolve(process.env.DATA_DIR || 'data'));
const stopPhotos = photoStorage.start();
const stopPeriodicFood = startPeriodicFoodWorker(periodicFood);
const stopReminders = startReminders(db);
const port = Number(process.env.PORT || 3086);
const host = process.env.HOST || '127.0.0.1';
const server = app.listen(port, host, () => console.log(`Foodtrack: http://${host}:${port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  stopAudioArchive();
  stopPhotos();
  const periodicFoodStopped = Promise.all([stopPeriodicFood(), stopReminders()]);
  server.close(async () => { await periodicFoodStopped; await extractionQueue.stop(); await codexServer.stop(); await db.close(); process.exit(0); });
});
