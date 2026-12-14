import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyHistory } from '../server/body.js';

test('profile snapshots preserve repeated readings, independent measures and goal changes', () => {
  const profile = { weight: 80, height: 180, gender: 'male', targetWeight: 75, targetDate: '2027-01-01' };
  const version = (hour, changes) => ({
    date: '2026-10-01', created_at: `2026-10-01T${hour}:00:00Z`,
    profile: JSON.stringify({ ...profile, ...changes })
  });
  const { goals, records } = bodyHistory([
    version(10, {}),
    version(11, { waist: 90 }),
    version(12, { waist: 90, age: 35 }),
    version(13, { waist: 90, weight: 81 }),
    version(14, { waist: 90, weight: 81, recordWaist: true, targetWeight: 76 })
  ]);
  assert.deepEqual(goals.map(g => g.target), [75,76]);
  assert.deepEqual(records, [
    { at: '2026-10-01T07:00', weight: 80 },
    { at: '2026-10-01T08:00', waist: 90, fat: 24 },
    { at: '2026-10-01T10:00', weight: 81 },
    { at: '2026-10-01T11:00', waist: 90, fat: 24 }
  ]);
});
