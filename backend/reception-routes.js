const express = require('express');
const crypto = require('node:crypto');
const { createEngine } = require('./reception-engine');
function secureEqual(a, b) { const x = Buffer.from(a || ''), y = Buffer.from(b || ''); return x.length === y.length && crypto.timingSafeEqual(x, y); }
module.exports = function receptionRoutes(db) {
  const router = express.Router(); const engine = createEngine(db);
  const wrap = fn => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Unable to process request.' }); if (!e.status) console.error(e); } };
  router.post('/agent/:tool', (req, res, next) => {
    if (!process.env.VOICE_TOOL_SECRET || !secureEqual(req.get('authorization'), `Bearer ${process.env.VOICE_TOOL_SECRET}`)) return res.status(401).json({ error: 'Invalid voice tool credentials.' });
    next();
  }, wrap(req => engine.execute(req.params.tool, req.body.args, req.body.call, false)));
  // Staff endpoints are local-only unless protected by a separately configured staff token.
  router.use((req, res, next) => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    const origin = req.get('origin');
    const localOrigin = !origin || /^http:\/\/(localhost|127\.0\.0\.1):(5173|5000)$/.test(origin);
    const authorized = process.env.STAFF_API_TOKEN ? secureEqual(req.get('authorization'), `Bearer ${process.env.STAFF_API_TOKEN}`) : local && localOrigin && !req.get('x-forwarded-for');
    if (!authorized) return res.status(401).json({ error: 'Staff access requires a valid staff token.' });
    next();
  });
  router.get('/state', wrap(req => ({ ...engine.snapshot(req.query.test === 'true'), integration: { provider: 'Retell', toolsConfigured: !!process.env.VOICE_TOOL_SECRET, phoneConnected: false } })));
  router.get('/dataset', wrap(req => {
    const summary = db.prepare(`SELECT COUNT(*) AS appointments, MIN(appointment_date) AS firstDate, MAX(appointment_date) AS lastDate,
      SUM(CASE WHEN status='Completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN booking_channel='Voice Agent' THEN 1 ELSE 0 END) AS voiceBookings,
      ROUND(SUM(CASE WHEN status='Completed' THEN price_inr ELSE 0 END),2) AS revenue FROM appointments`).get();
    summary.patients = db.prepare('SELECT COUNT(*) AS count FROM patients').get().count;
    const date = typeof req.query.date === 'string' ? req.query.date : summary.lastDate;
    const search = String(req.query.search || '').trim().slice(0,100);
    const status = String(req.query.status || 'All');
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const where = `WHERE (?='' OR a.appointment_date=?) AND (?='All' OR a.status=?)
      AND (CAST(a.patient_id AS TEXT) LIKE ? OR a.service LIKE ? OR p.locality LIKE ?)`;
    const params = [date || '',date || '',status,status,...Array(3).fill(`%${search}%`)];
    const total = db.prepare(`SELECT COUNT(*) AS count FROM appointments a LEFT JOIN patients p ON p.patient_id=a.patient_id ${where}`).get(...params).count;
    const rows = db.prepare(`SELECT a.*,p.age_bracket,p.gender,p.locality,p.acquisition_channel FROM appointments a LEFT JOIN patients p ON p.patient_id=a.patient_id ${where} ORDER BY a.appointment_date DESC,a.time_slot,a.appointment_id LIMIT 12 OFFSET ?`).all(...params,(page-1)*12);
    const services = db.prepare('SELECT service,COUNT(*) AS count FROM appointments GROUP BY service ORDER BY count DESC').all();
    const channels = db.prepare('SELECT booking_channel AS name,COUNT(*) AS count FROM appointments GROUP BY booking_channel ORDER BY count DESC').all();
    const statuses = db.prepare('SELECT status,COUNT(*) AS count FROM appointments GROUP BY status ORDER BY count DESC').all();
    return {summary,date,rows,total,page,pageSize:12,services,channels,statuses,sources:['backend/data/appointments.csv','backend/data/patients.csv']};
  }));
  router.put('/config', wrap(req => engine.saveConfig(req.body)));
  router.post('/availability', wrap(req => engine.availability(req.body, req.body.is_test === true)));
  router.post('/bookings', wrap(req => engine.execute('book_appointment', req.body, { call_id: req.body.call_id }, req.body.is_test === true)));
  router.patch('/bookings/:id', wrap(req => engine.status(req.params.id, req.body.status)));
  router.patch('/callbacks/:id', wrap(req => engine.resolveCallback(req.params.id)));
  router.post('/test/:tool', wrap(req => engine.execute(req.params.tool, req.body.args, req.body.call, true)));
  return router;
};
