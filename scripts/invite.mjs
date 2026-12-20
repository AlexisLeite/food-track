import { openDatabase } from '../server/database.js';
import { invite } from '../server/invitation.js';

const username = process.argv[2]?.trim().toLowerCase();
if (!username || !process.env.APP_ORIGIN) throw Error('Falta usuario o APP_ORIGIN.');
const db = await openDatabase();
try {
  const { link, expires } = await invite(db, process.env.APP_ORIGIN, username, { create: process.argv[3] === '--create' });
  console.log(link, new Date(expires).toISOString());
} finally { await db.close(); }
