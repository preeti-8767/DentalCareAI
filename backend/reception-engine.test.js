const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const express = require('express');
const { createEngine } = require('./reception-engine');
function fixture(t) {
  const db = new Database(':memory:'); t.after(() => db.close());
  const engine = createEngine(db, () => new Date('2026-12-14T03:00:00Z'));
  const args = { date: '2026-12-14', time: '09:00', doctor: 'Dr. Sarah Khan', service: 'Dental cleaning', patient_name: 'Fictional Patient', phone: '+15550102000', confirmed: true };
  const call = { call_id: 'call-1' }; return { db, engine, args, call };
}
test('confirmed booking persists, updates doctor schedule, and reserves the full duration', t => {
  const { engine, args, call } = fixture(t);
  const result = engine.execute('book_appointment', args, call, true);
  assert.equal(result.success, true); assert.equal(engine.snapshot(true).bookings.length, 1);
  const slots = engine.availability(args, true).slots;
  assert(!slots.some(s => ['09:00', '09:30'].includes(s.time)));
  assert(slots.some(s => s.time === '10:00'));
  assert.equal(engine.snapshot(true).calls[0].outcome, 'Appointment booked');
});
test('retries return the same booking, while a changed retry is rejected', t => {
  const { engine, args, call } = fixture(t);
  const one = engine.execute('book_appointment', args, call, true);
  const two = engine.execute('book_appointment', args, call, true);
  assert.equal(one.booking.id, two.booking.id); assert.equal(two.repeated, true);
  assert.throws(() => engine.execute('book_appointment', { ...args, time: '10:00' }, call, true), /already has/);
  assert.equal(engine.snapshot(true).bookings.length, 1);
});
test('two callers cannot claim an overlapping slot', t => {
  const { engine, args, call } = fixture(t);
  engine.execute('book_appointment', args, call, true);
  assert.throws(() => engine.execute('book_appointment', { ...args, time: '09:30' }, { call_id: 'call-2' }, true), /no longer available/);
  assert.equal(engine.snapshot(true).bookings.length, 1);
});
test('live bookings require reviewed setup and explicit patient confirmation', t => {
  const { engine, args, call } = fixture(t);
  assert.throws(() => engine.execute('book_appointment', args, call), /not been approved/);
  engine.saveConfig({ ...engine.config(), approved: true });
  assert.throws(() => engine.execute('book_appointment', { ...args, confirmed: false }, call), /explicitly confirm/);
  engine.execute('book_appointment', args, call);
  assert.equal(engine.snapshot().bookings.length, 1);
});
test('information and declined calls do not create appointments; callbacks are idempotent', t => {
  const { engine } = fixture(t);
  for (const outcome of ['Information only', 'Declined booking']) engine.execute('finish_call', { outcome, summary: 'Fictional test conversation.' }, { call_id: outcome }, true);
  const args = { patient_name: 'Fictional Caller', phone: '+15550102000', reason: 'Please call back.' };
  engine.execute('request_callback', args, { call_id: 'callback' }, true);
  engine.execute('request_callback', args, { call_id: 'callback' }, true);
  assert.equal(engine.snapshot(true).bookings.length, 0); assert.equal(engine.snapshot(true).callbacks.length, 1);
});
test('test bookings never reserve live availability or appear in live handoff', t => {
  const { engine, args, call } = fixture(t);
  engine.execute('book_appointment', args, call, true);
  assert.equal(engine.snapshot(false).bookings.length, 0);
  assert(engine.availability(args, false).slots.some(s => s.time === '09:00'));
  assert.throws(() => engine.execute('clinic_info', {}, call, false), /environment mismatch/);
});
test('closed days, past times, impossible dates, and closing-hour overruns are excluded', t => {
  const { engine, args } = fixture(t);
  assert.equal(engine.availability({ ...args, date: '2026-12-20' }, true).slots.length, 0);
  assert.throws(() => engine.availability({ ...args, date: '2026-02-30' }), /Invalid calendar date/);
  assert.throws(() => engine.availability({ ...args, date: '2026-12-13' }), /between today/);
  assert(!engine.availability(args).slots.some(s => s.time === '17:30'));
  engine.saveConfig({ ...engine.config(), open: '08:00' });
  assert(!engine.availability(args).slots.some(s => ['08:00', '08:30'].includes(s.time)));
});
test('cancelling releases a slot; invalid status transitions cannot resurrect records', t => {
  const { engine, args, call } = fixture(t);
  const { booking } = engine.execute('book_appointment', args, call, true);
  assert.throws(() => engine.status(booking.id, 'Completed'), /Invalid appointment status/);
  engine.status(booking.id, 'Cancelled');
  assert(engine.availability(args, true).slots.some(s => s.time === '09:00'));
  assert.throws(() => engine.status(booking.id, 'Confirmed'), /Invalid appointment status/);
});
test('records and clinic rules survive reopening the engine', t => {
  const { db, engine, args, call } = fixture(t);
  engine.saveConfig({ ...engine.config(), name: 'Test Clinic' });
  engine.execute('book_appointment', args, call, true);
  const reopened = createEngine(db);
  assert.equal(reopened.snapshot(true).bookings.length, 1); assert.equal(reopened.config().name, 'Test Clinic');
});
test('agent endpoints reject missing credentials and staff endpoints reject foreign origins', async t => {
  const db = new Database(':memory:'); const app = express(); app.use(express.json()); app.use('/api/reception', require('./reception-routes')(db));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const url = `http://127.0.0.1:${server.address().port}/api/reception`;
  const denied = await fetch(`${url}/agent/book_appointment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(denied.status, 401);
  const foreign = await fetch(`${url}/config`, { method: 'PUT', headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(foreign.status, 401);
});
