import test from 'node:test';
import assert from 'node:assert/strict';
import { rollingWeekProgress } from '../public/week-progress.js';
import { historyChart } from '../public/history.js';
import { buildHistory } from '../server/history.js';
const offset = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0,10);
const day = (date, calories) => ({date, actual:{calories}, target:{calories:1800}, maintenance:{calories:2400}, meals:calories===null?0:1, pendingMeals:0});
const days = Array.from({length:40},(_,i)=>day(offset('2026-10-01',i),1800));

test('a workout changes expenditure and balance but never the red intake average', () => {
 const start='2026-11-16', end='2026-11-22';
 const input={start,end,asOf:end,
  goals:[{date:start,profile:JSON.stringify({weight:85,targetWeight:75,expenditureMode:'workouts',dailyCalories:1771,expenditure:2156})}],
  meals:Array.from({length:7},(_,i)=>({date:offset(start,i),selected:JSON.stringify({calories:1800,protein:100,fat:60,carbs:215})}))};
 const original=buildHistory(input);
 for (const workoutDate of [end,offset(end,-1)]) {
  const updated=buildHistory({...input,workouts:[{date:workoutDate,confirmed:true,calories:926}]});
  const before=rollingWeekProgress(original.days,end), after=rollingWeekProgress(updated.days,end);
  const workoutDay=updated.days.find(day=>day.date===workoutDate);
  assert.equal(workoutDay.target.calories,1903);
  assert.equal(workoutDay.maintenance.calories,2288);
  assert.equal(after.get(end).consumed,before.get(end).consumed);
  assert.equal(after.get(end).balance,before.get(end).balance-132*(workoutDate===end?1:2));
  assert.equal(after.get(end).value,before.get(end).value);
  assert.equal(after.get(end).value,1800);
  for(const [date,point] of before)if(date<workoutDate)assert.deepEqual(after.get(date),point);
 }
});

test('each point includes exactly seven calendar days and does not reset on Sunday',()=>{
 const input=days.map(d=>({...d,actual:{calories:d.date==='2026-10-26'?9000:1800}}));
 const points=rollingWeekProgress(input,'2026-11-02');
 assert.equal(points.get('2026-11-01').consumed,9000+6*1800);
 assert.equal(points.get('2026-11-01').start,'2026-10-26');
 assert.equal(points.get('2026-11-02').consumed,7*1800);
 assert.equal(points.get('2026-11-01').maintenance,7*2400);
 assert.equal(points.get('2026-11-02').provisional,true);
 assert.equal(points.has('2026-11-03'),false);
});

test('rolling intake average does not follow changing daily goal or maintenance anchors',()=>{
 for(const source of ['target','maintenance']){
  const input=days.map((d,i)=>({...d,target:{calories:1500+i*10},maintenance:{calories:2300+i*10},actual:{calories:source==='target'?1500+i*10:2300+i*10}}));
  const points=rollingWeekProgress(input,'2026-11-01');
  for(const [date,point] of points){
   const values=input.filter(d=>d.date>=point.start && d.date<=date).map(d=>d.actual.calories);
   assert.ok(Math.abs(point.value-values.reduce((sum,v)=>sum+v,0)/values.length)<1e-8);
  }
 }
});

test('missing days are excluded rather than counted as zero and pending meals are identified',()=>{
 const input=days.map(d=>({...d,actual:{calories:d.date==='2026-10-28'?null:2400},pendingMeals:d.date==='2026-10-29'?1:0}));
 const points=rollingWeekProgress(input,'2026-11-01');
 const last=points.get('2026-11-01');
 assert.equal(last.missingDays,1);assert.equal(last.pendingDays,1);
 assert.equal(last.consumed,6*2400);assert.equal(last.balance,0);assert.equal(last.value,2400);
 assert.equal(points.has('2026-10-28'),false);
});

test('overlay covers the full range and respects a selected historical end date',()=>{
 const points=rollingWeekProgress(days,'2026-11-05',undefined,'2026-11-01');
 assert.equal(points.size,32);
 assert.equal(points.keys().next().value,'2026-10-01');
 assert.equal([...points.keys()].at(-1),'2026-11-01');
 assert.equal(points.get('2026-11-01').provisional,false);
});

test('clipped chart includes hidden six-day context and remains continuous across Sunday',()=>{
 const visible=days.filter(d=>d.date>='2026-10-30' && d.date<='2026-11-02');
 const history={start:visible[0].date,end:visible.at(-1).date,days:visible,balanceDays:days};
 const chart=historyChart(history,'calories',{asOf:'2026-11-02'});
 assert.match(chart,/balance registrado -4\.200 kcal/);
 assert.match(chart,/Últimos 7 días/);
 assert.match(chart,/Balance últimos 7 días/);
 const path=chart.match(/<path d="([^"]*)" class="chart-week-progress"/)[1];
 assert.equal((path.match(/M/g)||[]).length,1);
 assert.equal((path.match(/C/g)||[]).length,3);
 assert.doesNotMatch(historyChart(history,'protein',{asOf:'2026-11-02'}),/chart-week-progress/);
 const original=historyChart(history,'calories',{asOf:'2026-09-01'});
 const stripped=chart.replace(/<path d="[^"]*" class="chart-week-progress"><title>[^<]*<\/title><\/path>/g,'');
 assert.equal(stripped,original);
});

test('rolling chart interpolates missing edges and runs without extending past today', () => {
 const input=Array.from({length:45},(_,i)=>day(offset('2026-10-01',i),1800+i*10));
 for(const entry of input)if(['2026-10-14','2026-10-20','2026-10-21','2026-10-22','2026-11-09','2026-11-10'].includes(entry.date)){entry.actual.calories=null;entry.meals=0;}
 const snapshot=structuredClone(input);
 const chart=historyChart({start:input[0].date,end:input.at(-1).date,days:input},'calories',{asOf:'2026-11-10'});
 const path=chart.match(/<path d="([^"]*)" class="chart-week-progress"/)[1];
 assert.equal((path.match(/M/g)||[]).length,1);
 assert.equal((path.match(/C/g)||[]).length,40);
 const coordinates=[...path.matchAll(/([-\d.]+),([-\d.]+)/g)].map(match=>[Number(match[1]),Number(match[2])]);
 const x=date=>46+input.findIndex(day=>day.date===date)*360/(input.length-1);
 assert.ok(Math.abs(coordinates[0][0]-x('2026-10-01'))<.1);
 assert.ok(Math.abs(coordinates.at(-1)[0]-x('2026-11-10'))<.1);
 assert.deepEqual(input,snapshot);
 assert.equal(rollingWeekProgress(input,'2026-11-10').has('2026-11-10'),false);
});

test('the red line spans all 90 days with six earlier days for the initial average', () => {
  const start = '2026-08-01';
  const end = offset(start, 89);
  const balanceDays = Array.from({ length: 96 }, (_, i) => day(offset(start, i - 6), i < 6 ? 1700 : 2400));
  const chart = historyChart({ start, end, days: balanceDays.slice(6), balanceDays }, 'calories', { asOf: end });
  const path = chart.match(/<path d="([^"]*)" class="chart-week-progress"/)[1];
  assert.equal(path.match(/C/g).length, 89);
  assert.equal(rollingWeekProgress(balanceDays, end).get(start).value, 1800);
});
