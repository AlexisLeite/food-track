import { declaredCalories } from './declared-calories.js';
import { transaction } from './database.js';
import { randomUUID } from 'node:crypto';
import { profileAt } from './history.js';
import { validDate, today } from './nutrition.js';
const fail = (status, message) => Object.assign(new Error(message), {
  status
});
export function workoutEstimate(result, weight) {
  if (!Number.isFinite(weight) || weight < 30 || weight > 350) throw fail(400, 'No hay un peso válido para esa fecha.');
  if (!result || typeof result.details !== 'string' || result.details.length > 1500 || !Array.isArray(result.activities) || result.activities.length > 20) throw fail(502, 'La estimación del entrenamiento no es válida.');
  if (!result.activities.length) throw fail(400, result.details || 'Indicá qué entrenamiento hiciste y cuánto duró.');
  const activities = result.activities.map(a => {
    if (!a || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 200 || !Number.isFinite(a.minutes) || a.minutes <= 0 || a.minutes > 720 || !Number.isFinite(a.met) || a.met < 1 || a.met > 25) throw fail(502, 'La duración o intensidad estimada no es válida.');
    // Only energy above resting expenditure; rest is already included in the base.
    return {
      name: a.name,
      minutes: a.minutes,
      met: a.met,
      calories: Math.round((a.met - 1) * 3.5 * weight / 200 * a.minutes)
    };
  });
  if (activities.reduce((sum, a) => sum + a.minutes, 0) > 720) throw fail(400, 'El entrenamiento no puede superar 12 horas.');
  return {
    activities,
    weight,
    details: result.details,
    calories: activities.reduce((sum, a) => sum + a.calories, 0)
  };
}
export function workoutOptions(result, weight, caloriesDeclared = null) {
  if (!Array.isArray(result?.options) || result.options.length !== 3) throw fail(502, 'No se recibieron tres opciones de entrenamiento válidas.');
  const options = result.options.map(option => {
    if (typeof option?.name !== 'string' || !option.name.trim() || option.name.length > 200) throw fail(502, 'La opción de entrenamiento no es válida.');
    return {
      name: option.name,
      ...workoutEstimate(option, weight),
      ...(caloriesDeclared === null ? {} : { calories: caloriesDeclared, caloriesDeclared: true })
    };
  });
  return {
    options,
    weight,
    selectedIndex: null
  };
}
export const workoutData = row => ({
  id: row.id,
  date: row.date,
  description: row.description,
  estimate: JSON.parse(row.estimate),
  confirmed: !!row.confirmed,
  calories: row.confirmed ? JSON.parse(row.estimate).calories : 0,
  createdAt: row.created_at
});
export async function installWorkouts(app, db, withSubmission, analyzer, queue, limits) {
  if (db.dialect !== 'postgresql') await db.exec(`CREATE TABLE IF NOT EXISTS workouts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,date TEXT NOT NULL,description TEXT NOT NULL,estimate TEXT NOT NULL,confirmed INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS workouts_user_date ON workouts(user_id,date);`);
  const getProfile = async (userId, date) => profileAt(await db.prepare('SELECT date,profile FROM profile_timeline WHERE user_id=? AND date<=? ORDER BY date').all(userId, date), date);
  const owned = async req => {
    const row = await db.prepare('SELECT * FROM workouts WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
    if (!row) throw fail(404, 'No se encontró el entrenamiento.');
    return row;
  };
  app.get('/api/workouts', async (req, res) => {
    const date = req.query.date || today();
    if (!validDate(date)) throw fail(400, 'Fecha inválida.');
    res.json({
      workouts: (await db.prepare('SELECT * FROM workouts WHERE user_id=? AND date=? ORDER BY created_at').all(req.user.id, date)).map(workoutData),
      profile: await getProfile(req.user.id, date)
    });
  });
  app.post('/api/workouts/custom', withSubmission(async (req, res) => {
    if (req.user.enable_codex_extraction !== 1) throw fail(403, 'No tenés autorización para usar esta función.');
    const { date, type, minutes, calories } = req.body || {};
    if (!validDate(date) || date > today()) throw fail(400, 'Elegí una fecha de hoy o anterior.');
    if (typeof type !== 'string' || !type.trim() || type.length > 100) throw fail(400, 'Indicá el tipo de entrenamiento.');
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) throw fail(400, 'Indicá entre 1 y 720 minutos.');
    if (!Number.isInteger(calories) || calories < 1 || calories > 10000) throw fail(400, 'Indicá entre 1 y 10.000 kcal.');
    const profile = await getProfile(req.user.id, date);
    if (profile?.expenditureMode !== 'workouts') throw fail(400, 'Elegí el perfil de gasto Por entrenamientos para esa fecha.');
    const id = randomUUID();
    const name = type.trim();
    const estimate = {
      custom: true, caloriesDeclared: true, calories, weight: profile.weight,
      activities: [{ name, minutes, calories }], details: 'Entrenamiento personalizado'
    };
    await transaction(db, async () => {
      await limits.take(req.user.id, 'workout', id);
      await db.prepare('INSERT INTO workouts(id,user_id,date,description,estimate,confirmed,created_at) VALUES(?,?,?,?,?,1,?)')
        .run(id, req.user.id, date, name, JSON.stringify(estimate), new Date().toISOString());
    });
    res.status(201).json({ workout: workoutData(await db.prepare('SELECT * FROM workouts WHERE id=?').get(id)) });
  }));
  app.post('/api/workouts', withSubmission(async (req, res) => {
    if (req.user.enable_codex_extraction !== 1) throw fail(403, 'No tenés autorización para usar esta función. Contactá con el administrador.');
    const {
      date,
      description
    } = req.body || {};
    if (!validDate(date) || date > today()) throw fail(400, 'Elegí una fecha de hoy o anterior.');
    const profile = await getProfile(req.user.id, date);
    if (profile?.expenditureMode !== 'workouts') throw fail(400, 'Elegí el perfil de gasto Por entrenamientos para esa fecha.');
    if (typeof description !== 'string' || !description.trim() || description.length > 1500) throw fail(400, 'Describí el entrenamiento en hasta 1500 caracteres.');
    const id = await queue.enqueue({
      userId: req.user.id,
      kind: 'workout',
      resourceId: req.get('X-Submission-ID') || randomUUID(),
      payload: {
        date,
        description: description.trim(),
        weight: profile.weight
      },
      key: req.get('X-Submission-ID') || randomUUID(),
      reserve: async id => await limits.take(req.user.id, 'workout', id)
    });
    await queue.respond(req, res, id, 201);
  }));
  queue.register('workout', async job => {
    const previous = await db.prepare('SELECT * FROM workouts WHERE id=?').get(job.id);
    if (previous) return {
      workout: workoutData(previous)
    };
    const {
      date,
      description,
      weight
    } = job.payload;
    const estimate = workoutOptions(await analyzer(description), weight, declaredCalories(description));
    if ((await db.prepare('SELECT enable_codex_extraction FROM users WHERE id=?').get(job.user_id))?.enable_codex_extraction !== 1) throw fail(403, 'No tenés autorización para usar esta función. Contactá con el administrador.');
    await db.prepare('INSERT INTO workouts(id,user_id,date,description,estimate,created_at) VALUES(?,?,?,?,?,?)').run(job.id, job.user_id, date, description, JSON.stringify(estimate), job.created_at);
    return {
      workout: workoutData(await db.prepare('SELECT * FROM workouts WHERE id=?').get(job.id))
    };
  });
  if (db.dialect !== 'postgresql') await db.exec(`CREATE TABLE IF NOT EXISTS workout_clarifications(id TEXT PRIMARY KEY,workout_id TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,instructions TEXT NOT NULL,estimate TEXT NOT NULL,created_at TEXT NOT NULL);`);
  app.post('/api/workouts/:id/analyze', withSubmission(async (req, res) => {
    const workout = await owned(req),
      instructions = req.body?.instructions;
    if (JSON.parse(workout.estimate).custom) throw fail(400, 'Este entrenamiento tiene valores ingresados manualmente.');
    if (typeof instructions !== 'string' || !instructions.trim() || instructions.length > 1500) throw fail(400, 'Describí la aclaración en hasta 1500 caracteres.');
    const id = await queue.enqueue({
      userId: req.user.id,
      kind: 'workout-clarification',
      resourceId: workout.id,
      payload: {
        instructions: instructions.trim()
      },
      key: req.get('X-Submission-ID') || randomUUID(),
      reserve: async id => await limits.take(req.user.id, 'clarification', id)
    });
    await queue.respond(req, res, id);
  }));
  queue.register('workout-clarification', async job => {
    const row = await owned({
      user: {
        id: job.user_id
      },
      params: {
        id: job.resource_id
      }
    });
    if (await db.prepare('SELECT id FROM workout_clarifications WHERE id=?').get(job.id)) return {
      workout: workoutData(row)
    };
    const prior = (await db.prepare(`SELECT instructions FROM workout_clarifications WHERE workout_id=? ORDER BY created_at,${db.dialect === 'postgresql' ? 'ordinal' : 'rowid'}`).all(row.id)).map(a => a.instructions);
    const context = `${row.description}\nCorrecciones anteriores: ${JSON.stringify(prior.slice(-10))}\nNueva corrección: ${job.payload.instructions}`;
    const calories = declaredCalories(row.description, ...prior, job.payload.instructions);
    const estimate = workoutOptions(await analyzer(context, { clarification: true }), JSON.parse(row.estimate).weight, calories);
    if ((await db.prepare('SELECT enable_codex_extraction FROM users WHERE id=?').get(job.user_id))?.enable_codex_extraction !== 1) throw fail(403, 'No tenés autorización para usar esta función. Contactá con el administrador.');
    await transaction(db, async () => {
      await db.prepare('INSERT INTO workout_clarifications(id,workout_id,instructions,estimate,created_at) VALUES(?,?,?,?,?)').run(job.id, row.id, job.payload.instructions, JSON.stringify(estimate), new Date().toISOString());
      // Keep the confirmed expenditure until the user chooses a revised option.
      await db.prepare('UPDATE workouts SET estimate=? WHERE id=?').run(JSON.stringify({
        ...JSON.parse(row.estimate),
        ...estimate
      }), row.id);
    });
    return {
      workout: workoutData(await db.prepare('SELECT * FROM workouts WHERE id=?').get(row.id))
    };
  });
  app.put('/api/workouts/:id/confirm', async (req, res) => {
    const row = await owned(req);
    if ((await getProfile(req.user.id, row.date))?.expenditureMode !== 'workouts') throw fail(400, 'Este día no usa el perfil Por entrenamientos.');
    let estimate = JSON.parse(row.estimate);
    if (estimate.options) {
      const index = req.body?.optionIndex ?? (row.confirmed ? estimate.selectedIndex : null);
      if (!Number.isInteger(index) || index < 0 || index >= estimate.options.length) throw fail(400, 'Elegí una de las opciones de entrenamiento.');
      estimate = {
        ...estimate,
        ...estimate.options[index],
        caloriesDeclared: estimate.options[index].caloriesDeclared,
        selectedIndex: index
      };
    }
    await db.prepare('UPDATE workouts SET confirmed=1,estimate=? WHERE id=?').run(JSON.stringify(estimate), row.id);
    res.json({
      workout: workoutData(await db.prepare('SELECT * FROM workouts WHERE id=?').get(row.id))
    });
  });
  app.delete('/api/workouts/:id', async (req, res) => {
    const row = await owned(req);
    if (await queue.active(row.id)) throw fail(409, 'Esperá a que termine el análisis para eliminar este entrenamiento.');
    await db.prepare('DELETE FROM workouts WHERE id=?').run(row.id);
    res.json({
      ok: true
    });
  });
}
