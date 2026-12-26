import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessage, localTime } from '../supabase/functions/hub-reminder/message.js';
const D = (collection, id, data) => ({ collection, id, data }), T = '2027-01-05'; // a Tuesday
const body = (docs, day = T) => buildMessage(docs, day).body;

test('lists what is late, due and soon, and leaves out finished and quiet to-dos', () => {
  const b = body([D('tasks', '1', { title: 'Late', due: '2027-01-01' }), D('tasks', '2', { title: 'Now', due: T }), D('tasks', '3', { title: 'Soon', due: '2027-01-08' }), D('tasks', '4', { title: 'Far', due: '2027-01-09' }), D('tasks', '5', { title: 'Finished', due: T, done: true }), D('tasks', '6', { title: 'Hushed', due: T, quiet: 'yes' })]);
  assert.equal(b, 'Overdue: Late\nDue today: Now\nDue soon: Soon');
});
test('offers top-priority options when nothing is due, and never quiet ones', () => {
  const docs = ['A', 'B', 'C', 'E'].map((t, i) => D('tasks', t, { title: t, priority: '0', order: i, size: '1 hour' })).concat(D('tasks', 'q', { title: 'Hushed', priority: '0', quiet: 'yes' }), D('tasks', 'l', { title: 'Low', priority: '3' }));
  const a = body(docs), b = body(docs, '2027-01-06');
  assert.match(a, /^Nothing due\. Options for today: . \(1 hour\); . \(1 hour\); . \(1 hour\)$/);
  assert.notEqual(a, b); assert.doesNotMatch(a + b, /Hushed|Low/);
});
test('quiet to-dos stay out even when they are all that is left', () => assert.equal(body([D('tasks', 'q', { title: 'Hushed', priority: '1', quiet: 'yes' })]), 'Nothing is due.'));
test('approximate dates appear only on the first weekday of the month', () => {
  const d = [D('dates', 'b', { title: 'Baby', date: '2027-04-01', approx: true })];
  assert.match(body(d, '2027-04-01'), /Baby/); assert.doesNotMatch(body(d, '2027-04-02'), /Baby/);
  const m = [D('dates', 'm', { title: 'May', date: '2027-05-01', approx: true })]; // May 1 is a Saturday
  assert.match(body(m, '2027-05-03'), /May/);
});
test('Monday brings the focus or a check-in line', () => {
  assert.match(body([], '2027-01-04'), /No check-in for last week/);
  assert.match(body([D('checkins', '2026-12-28', { focus: 'Rest' })], '2027-01-04'), /focus: Rest/);
});
test('decisions', () => assert.match(body([D('decisions', '1', { title: 'Home', by: '2027-01-10' }), D('decisions', '2', { title: 'Car', decision: 'Keep', lookback: '2027-01-01' })]), /To decide: Home\nTo look back on: Car/));
test('local time follows daylight saving', () => {
  assert.deepEqual(localTime(new Date('2027-01-04T14:38:00Z'), 'America/Los_Angeles'), { today: '2027-01-04', hour: 6, weekend: false });
  assert.equal(localTime(new Date('2027-07-05T13:38:00Z'), 'America/Los_Angeles').hour, 6);
  assert.equal(localTime(new Date('2027-01-03T14:38:00Z'), 'America/Los_Angeles').weekend, true);
});
