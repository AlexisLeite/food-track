import { validDate } from './nutrition.js';

const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Montevideo', dateStyle: 'short', timeStyle: 'short'
});

export function bodyHistory(versions) {
  const goals = [];
  const records = [];
  let previous = {};
  for (const row of versions) {
    const profile = JSON.parse(row.profile);
    const { weight, waist, gender, height, targetWeight, targetDate } = profile;
    const time = Date.parse(row.created_at);
    const local = Number.isFinite(time) ? clock.format(time).replace(' ', 'T') : '';
    // Legacy snapshots may carry only a date, encoded as midnight UTC.
    const at = local.startsWith(row.date) ? local : row.date + 'T00:00';
    const weightChanged = Number.isFinite(weight) && (previous.weight !== weight || profile.recordWeight);
    const waistChanged = Number.isFinite(waist) && (previous.waist !== waist || profile.recordWaist);
    if (weightChanged || waistChanged) {
      const record = { at };
      if (weightChanged) record.weight = weight;
      if (waistChanged) {
        record.waist = waist;
        // Relative Fat Mass, Woolcott & Bergman (2018), doi:10.1038/s41598-018-29362-1
        const fat = 64 - 20 * height / waist + (gender === 'female' ? 12 : 0);
        if (['male', 'female'].includes(gender) && fat > 0 && fat < 100) record.fat = fat;
      }
      records.push(record);
    }
    if (Number.isFinite(weight) && Number.isFinite(targetWeight) && validDate(targetDate)
      && (!goals.length || previous.targetWeight !== targetWeight || previous.targetDate !== targetDate)) {
      goals.push({ at, weight, target: targetWeight, until: targetDate });
    }
    previous = profile;
  }
  return { goals, records };
}

export function installBody(app, db) {
  app.get('/api/body', async (req, res) => {
    const versions = await db.prepare(`SELECT date, created_at, profile, id FROM profile_versions WHERE user_id=?
      UNION ALL
      SELECT date, NULL, profile, 0 FROM profile_goals g WHERE user_id=?
        AND NOT EXISTS (SELECT 1 FROM profile_versions v WHERE v.user_id=g.user_id AND v.date=g.date)
      ORDER BY date,id`).all(req.user.id, req.user.id);
    res.set('Cache-Control', 'no-store');
    res.json(bodyHistory(versions));
  });
}
