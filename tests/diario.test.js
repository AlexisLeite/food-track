import test from 'node:test';
import assert from 'node:assert/strict';
import { portionWeight, diary } from '../public/prototipo/diario.js';

test('diary uses the total weight, never the serving description or just an ingredient', () => {
  for (const [portion, label] of [
    ['650 g aprox.: 1 fuente pequeña', '≈ 650 g'],
    ['Aprox. 150 g, 1 omelette', '≈ 150 g'],
    ['2 unidades, aproximadamente 180 gramos en total', '≈ 180 g'],
    ['Aproximadamente 350 g: 200 g de arroz y 150 g de pollo', '≈ 350 g'],
    ['1 barra, aproximadamente 25,5 grs', '≈ 25,5 g'],
    ['150 g de arroz y 50 g de pollo', ''],
    ['2 unidades de 75 g cada una', ''],
    ['1 taza de 250 ml', ''],
    [null, '']
  ]) assert.equal(portionWeight(portion), label);
});

test('diary retains calorie thresholds, with only weight and calories in meal previews', () => {
  const html = diary({
    totals:{calories:2100}, target:2000, maintenance:2300, week:{total:14800,target:14000,maintenance:16000},
    meals:[{id:'1', selected:{name:'Gramajo', calories:640, portion:'400 g aprox.: plato grande', details:'con más aceite'}}],
    progress:'', photoFormats:'image/jpeg'
  });
  assert.match(html,/within-maintenance/);
  assert.match(html,/Gramajo.*≈ 400 g/);
  assert.doesNotMatch(html,/plato grande|aceite|variantes|Disponibles|chevron-right/);
});
