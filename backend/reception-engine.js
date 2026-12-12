const crypto = require('node:crypto');

const defaults = {
  name: 'Smile Dental Clinic', timezone: 'Asia/Kolkata', open: '09:00', close: '18:00',
  closedDays: [0], doctors: ['Dr. Sarah Khan', 'Dr. James Lee'],
  services: [{ name: 'Consultation', minutes: 30 }, { name: 'Dental cleaning', minutes: 60 }, { name: 'Dental filling', minutes: 60 }],
  address: '', phone: '', approved: false,
  faqs: 'Bring your ID and previous dental records. Arrive 10 minutes before your appointment.'
};
function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error; }
function text(value, name, max = 300) { if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`${name} is required (maximum ${max} characters).`); return value.trim(); }
function minute(time) { if (!/^\d{2}:\d{2}$/.test(time) || Number(time.slice(0, 2)) > 23 || Number(time.slice(3)) > 59) fail('Invalid time. Use HH:mm.'); return Number(time.slice(0, 2)) * 60 + Number(time.slice(3)); }
function time(value) { return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; }
function clinicClock(zone, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
function createEngine(db, now = () => new Date()) {
  db.exec(`CREATE TABLE IF NOT EXISTS reception_config (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reception_calls (id TEXT PRIMARY KEY, patient_name TEXT, phone TEXT, outcome TEXT NOT NULL DEFAULT 'In progress', summary TEXT NOT NULL DEFAULT '', transcript TEXT NOT NULL DEFAULT '', is_test INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reception_bookings (id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, call_id TEXT NOT NULL, patient_name TEXT NOT NULL, phone TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL, minutes INTEGER NOT NULL, doctor TEXT NOT NULL, service TEXT NOT NULL, status TEXT NOT NULL, is_test INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reception_schedule ON reception_bookings(date, doctor, is_test);
    CREATE TABLE IF NOT EXISTS reception_callbacks (id TEXT PRIMARY KEY, call_id TEXT UNIQUE NOT NULL, patient_name TEXT NOT NULL, phone TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending', is_test INTEGER NOT NULL, created_at TEXT NOT NULL);`);
  db.prepare('INSERT OR IGNORE INTO reception_config VALUES (1, ?)').run(JSON.stringify(defaults));
  const config = () => JSON.parse(db.prepare('SELECT value FROM reception_config WHERE id=1').get().value);
  function saveConfig(input) {
    const c = { ...defaults, ...input };
    c.name = text(c.name, 'Clinic name', 100);
    try { clinicClock(c.timezone); } catch { fail('Choose a valid IANA timezone.'); }
    if (minute(c.open) >= minute(c.close)) fail('Closing time must be after opening time.');
    if (!Array.isArray(c.doctors) || !c.doctors.length || c.doctors.length > 20) fail('Add between 1 and 20 doctors.');
    c.doctors = [...new Set(c.doctors.map(d => text(d, 'Doctor name', 100)))];
    if (!Array.isArray(c.services) || !c.services.length || c.services.length > 30) fail('Add between 1 and 30 services.');
    c.services = c.services.map(s => ({ name: text(s.name, 'Service', 100), minutes: Number(s.minutes) }));
    if (c.services.some(s => !Number.isInteger(s.minutes) || s.minutes < 30 || s.minutes > 240 || s.minutes % 30)) fail('Service duration must be a multiple of 30 minutes (30–240).');
    if (new Set(c.services.map(s => s.name)).size !== c.services.length) fail('Service names must be unique.');
    if (!Array.isArray(c.closedDays) || c.closedDays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) fail('Invalid closed days.');
    c.faqs = String(c.faqs || '').slice(0, 10000); c.address = String(c.address || '').slice(0, 500); c.phone = String(c.phone || '').slice(0, 30); c.approved = c.approved === true;
    db.prepare('UPDATE reception_config SET value=? WHERE id=1').run(JSON.stringify(c)); return c;
  }
  function availability(args, isTest = false) {
    const c = config(); const date = text(args.date, 'Date', 10); const day = new Date(`${date}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) fail('Invalid calendar date.');
    const clock = clinicClock(c.timezone, now());
    if (date < clock.date || day > new Date(now().getTime() + 180 * 86400000)) fail('Choose a date between today and 180 days ahead.');
    const service = c.services.find(s => s.name === args.service); if (!service) fail('Select a configured service.');
    const doctors = args.doctor ? c.doctors.filter(d => d === args.doctor) : c.doctors;
    if (!doctors.length) fail('Unknown doctor.');
    const slots = [];
    if (!c.closedDays.includes(day.getUTCDay())) {
      const booked = db.prepare("SELECT * FROM reception_bookings WHERE date=? AND is_test=? AND status != 'Cancelled'").all(date, Number(isTest));
      for (const doctor of doctors) for (let start = minute(c.open); start + service.minutes <= minute(c.close); start += 30) {
        if (date === clock.date && start <= minute(clock.time)) continue;
        if (!booked.some(b => b.doctor === doctor && start < minute(b.time) + b.minutes && start + service.minutes > minute(b.time))) slots.push({ date, time: time(start), doctor, service: service.name, minutes: service.minutes });
      }
    }
    return { timezone: c.timezone, slots };
  }
  function recordCall(call, isTest) {
    const id = text(call.call_id, 'Call ID', 200); const stamp = now().toISOString();
    const old = db.prepare('SELECT is_test FROM reception_calls WHERE id=?').get(id);
    if (old && old.is_test !== Number(isTest)) fail('Call environment mismatch.', 409);
    db.prepare(`INSERT INTO reception_calls(id,is_test,created_at,updated_at,transcript) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at, transcript=CASE WHEN length(excluded.transcript)>length(reception_calls.transcript) THEN excluded.transcript ELSE reception_calls.transcript END`).run(id, Number(isTest), stamp, stamp, String(call.transcript || '').slice(0, 50000));
    return id;
  }
  const book = db.transaction((args, call, isTest) => {
    if (!isTest && !config().approved) fail('Clinic setup has not been approved by staff.', 409);
    const callId = recordCall(call, isTest);
    if (args.confirmed !== true) fail('Patient must explicitly confirm before booking.');
    const name = text(args.patient_name, 'Patient name', 100); const phone = text(args.phone, 'Phone', 30);
    if (!/^\+?[\d ()-]{7,25}$/.test(phone)) fail('Provide a valid callback phone number.');
    const key = `${isTest ? 'test' : 'live'}:${callId}`;
    const existing = db.prepare('SELECT * FROM reception_bookings WHERE request_key=?').get(key);
    if (existing) {
      if (['date', 'time', 'doctor', 'service'].some(k => existing[k] !== args[k]) || existing.patient_name !== name || existing.phone !== phone) fail('This call already has a different booking. Request staff help to change it.', 409);
      return { success: true, booking: existing, repeated: true };
    }
    const slot = availability(args, isTest).slots.find(s => s.time === args.time && s.doctor === args.doctor);
    if (!slot) fail('That slot is no longer available. Check availability and offer another time.', 409);
    const booking = { id: crypto.randomUUID(), request_key: key, call_id: callId, patient_name: name, phone, ...slot, status: 'Confirmed', is_test: Number(isTest), created_at: now().toISOString() };
    db.prepare(`INSERT INTO reception_bookings VALUES (@id,@request_key,@call_id,@patient_name,@phone,@date,@time,@minutes,@doctor,@service,@status,@is_test,@created_at)`).run(booking);
    db.prepare("UPDATE reception_calls SET patient_name=?,phone=?,outcome='Appointment booked',summary=? WHERE id=?").run(name, phone, `${slot.service} with ${slot.doctor} on ${slot.date} at ${slot.time}. Patient confirmed.`, callId);
    return { success: true, booking, message: 'Confirmed and automatically added to the doctor schedule.' };
  });
  function execute(name, args = {}, call, isTest = false) {
    const id = recordCall(call, isTest);
    if (name === 'clinic_info') return { ...config(), current: clinicClock(config().timezone, now()) };
    if (name === 'check_availability') return availability(args, isTest);
    if (name === 'book_appointment') return book.immediate(args, call, isTest);
    if (name === 'request_callback') {
      const patient = text(args.patient_name, 'Patient name', 100), phone = text(args.phone, 'Phone', 30), reason = text(args.reason, 'Reason', 1000);
      db.prepare('INSERT OR IGNORE INTO reception_callbacks(id,call_id,patient_name,phone,reason,is_test,created_at) VALUES (?,?,?,?,?,?,?)').run(crypto.randomUUID(), id, patient, phone, reason, Number(isTest), now().toISOString());
      db.prepare("UPDATE reception_calls SET patient_name=?,phone=?,outcome='Staff callback',summary=? WHERE id=?").run(patient, phone, reason, id);
      return { success: true, message: 'Reception follow-up queued.' };
    }
    if (name === 'finish_call') {
      if (!['Information only', 'Declined booking', 'Disconnected'].includes(args.outcome)) fail('Invalid call outcome.');
      db.prepare("UPDATE reception_calls SET outcome=CASE WHEN outcome='In progress' THEN ? ELSE outcome END,summary=CASE WHEN outcome='In progress' THEN ? ELSE summary END WHERE id=?").run(args.outcome, text(args.summary, 'Summary', 2000), id);
      return { success: true };
    }
    fail('Unknown agent tool.', 404);
  }
  function snapshot(isTest = false) {
    const test = Number(isTest);
    return { config: config(), clock: clinicClock(config().timezone, now()), bookings: db.prepare('SELECT * FROM reception_bookings WHERE is_test=? ORDER BY date,time').all(test), calls: db.prepare('SELECT * FROM reception_calls WHERE is_test=? ORDER BY updated_at DESC LIMIT 100').all(test), callbacks: db.prepare('SELECT * FROM reception_callbacks WHERE is_test=? ORDER BY created_at DESC').all(test) };
  }
  function status(id, status) {
    const b = db.prepare('SELECT * FROM reception_bookings WHERE id=?').get(id); if (!b) fail('Booking not found.', 404);
    const allowed = { Confirmed: ['Checked in', 'Cancelled'], 'Checked in': ['Completed', 'Cancelled'], Completed: [], Cancelled: [] };
    if (!allowed[b.status].includes(status)) fail('Invalid appointment status transition.', 409);
    db.prepare('UPDATE reception_bookings SET status=? WHERE id=?').run(status, id);
    return { success: true };
  }
  return { config, saveConfig, availability, execute, snapshot, status, resolveCallback(id) { const result = db.prepare("UPDATE reception_callbacks SET status='Resolved' WHERE id=?").run(id); if (!result.changes) fail('Callback not found.', 404); return { success: true }; } };
}
module.exports = { createEngine, clinicClock };
