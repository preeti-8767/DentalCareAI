
const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const csv = require('csv-parser');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 5000;

app.use(cors());
app.use(express.json({ limit: '128kb' }));

const dataDir = path.join(__dirname, 'data');
const db = new Database(path.join(__dirname, 'dentalcare.db'));

db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
app.use('/api/reception', require('./reception-routes')(db));

db.exec(`
  CREATE TABLE IF NOT EXISTS patients (
    patient_id INTEGER PRIMARY KEY,
    age_bracket TEXT,
    gender TEXT,
    acquisition_channel TEXT,
    first_visit_date TEXT,
    locality TEXT
  );

  CREATE TABLE IF NOT EXISTS appointments (
    appointment_id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL,
    appointment_date TEXT,
    day_of_week TEXT,
    hour_slot INTEGER,
    time_slot TEXT,
    service TEXT,
    price_inr REAL,
    status TEXT,
    is_first_time_patient INTEGER,
    booking_channel TEXT,
    FOREIGN KEY (patient_id) REFERENCES patients(patient_id)
  );
`);

function readCsv(filename) {
  return new Promise((resolve, reject) => {
    const rows = [];
    const file = path.join(dataDir, filename);

    if (!fs.existsSync(file)) {
      return reject(new Error(`Missing CSV file: ${file}`));
    }

    fs.createReadStream(file)
      .pipe(csv())
      .on('data', row => rows.push(row))
      .on('end', () => resolve(rows))
      .on('error', reject);
  });
}

async function importCsvData() {
  const patientCount = db.prepare(
    'SELECT COUNT(*) AS count FROM patients'
  ).get().count;

  if (patientCount === 0) {
    const rows = await readCsv('patients.csv');

    const insert = db.prepare(`
      INSERT INTO patients VALUES (?, ?, ?, ?, ?, ?)
    `);

    const insertMany = db.transaction(items => {
      for (const p of items) {
        insert.run(
          Number(p.patient_id),
          p.age_bracket,
          p.gender,
          p.acquisition_channel,
          p.first_visit_date,
          p.locality
        );
      }
    });

    insertMany(rows);
    console.log(`Imported ${rows.length} patients`);
  }

  const appointmentCount = db.prepare(
    'SELECT COUNT(*) AS count FROM appointments'
  ).get().count;

  if (appointmentCount === 0) {
    const rows = await readCsv('appointments.csv');

    const insert = db.prepare(`
      INSERT INTO appointments
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertMany = db.transaction(items => {
      for (const a of items) {
        insert.run(
          Number(a.appointment_id),
          Number(a.patient_id),
          a.appointment_date,
          a.day_of_week,
          Number(a.hour_slot),
          a.time_slot,
          a.service,
          Number(a.price_inr),
          a.status,
          String(a.is_first_time_patient).toLowerCase() === 'true' ? 1 : 0,
          a.booking_channel
        );
      }
    });

    insertMany(rows);
    console.log(`Imported ${rows.length} appointments`);
  }
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'DentalCareAI API is running'
  });
});

// Dashboard statistics
app.get('/api/dashboard', (req, res) => {
  try {
    const patients = db.prepare(
      'SELECT COUNT(*) AS total FROM patients'
    ).get().total;

    const stats = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'No-Show' THEN 1 ELSE 0 END) AS noShows,
        SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled,
        ROUND(
          COALESCE(
            SUM(CASE WHEN status = 'Completed' THEN price_inr ELSE 0 END),
            0
          ), 2
        ) AS revenue
      FROM appointments
    `).get();

    res.json({
      patients,
      total: stats.total,
      completed: stats.completed || 0,
      noShows: stats.noShows || 0,
      cancelled: stats.cancelled || 0,
      revenue: stats.revenue || 0
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({ error: 'Failed to load dashboard' });
  }
});

// List and search patients
app.get('/api/patients', (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const term = `%${search}%`;

    const rows = db.prepare(`
      SELECT * FROM patients
      WHERE CAST(patient_id AS TEXT) LIKE ?
         OR gender LIKE ?
         OR locality LIKE ?
         OR age_bracket LIKE ?
      ORDER BY patient_id
      LIMIT ? OFFSET ?
    `).all(term, term, term, term, limit, offset);

    res.json(rows);
  } catch (error) {
    console.error('Patients error:', error);
    res.status(500).json({ error: 'Failed to load patients' });
  }
});

// Patient details and appointment history
app.get('/api/patients/:id', (req, res) => {
  try {
    const patient = db.prepare(
      'SELECT * FROM patients WHERE patient_id = ?'
    ).get(req.params.id);

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const appointments = db.prepare(`
      SELECT * FROM appointments
      WHERE patient_id = ?
      ORDER BY appointment_date DESC, time_slot DESC
    `).all(req.params.id);

    res.json({ ...patient, appointments });
  } catch (error) {
    console.error('Patient details error:', error);
    res.status(500).json({ error: 'Failed to load patient details' });
  }
});

// List and filter appointments
app.get('/api/appointments', (req, res) => {
  try {
    const { date, status, search } = req.query;

    let sql = `
      SELECT
        a.*,
        p.age_bracket,
        p.gender,
        p.locality
      FROM appointments a
      LEFT JOIN patients p ON p.patient_id = a.patient_id
      WHERE 1 = 1
    `;

    const params = [];

    if (date) {
      sql += ' AND a.appointment_date = ?';
      params.push(date);
    }

    if (status) {
      sql += ' AND a.status = ?';
      params.push(status);
    }

    if (search) {
      sql += ` AND (
        CAST(a.patient_id AS TEXT) LIKE ?
        OR a.service LIKE ?
        OR p.locality LIKE ?
      )`;
      const term = `%${search}%`;
      params.push(term, term, term);
    }

    sql += ' ORDER BY a.appointment_date DESC, a.hour_slot ASC LIMIT 500';

    const rows = db.prepare(sql).all(...params);
    res.json(rows);
  } catch (error) {
    console.error('Appointments error:', error);
    res.status(500).json({ error: 'Failed to load appointments' });
  }
});

// Update appointment status
app.patch('/api/appointments/:id/status', (req, res) => {
  try {
    const allowed = ['Completed', 'No-Show', 'Cancelled'];

    if (!allowed.includes(req.body.status)) {
      return res.status(400).json({
        error: 'Status must be Completed, No-Show, or Cancelled'
      });
    }

    const result = db.prepare(`
      UPDATE appointments
      SET status = ?
      WHERE appointment_id = ?
    `).run(req.body.status, Number(req.params.id));

    if (!result.changes) {
      return res.status(404).json({ error: 'Appointment not found' });
    }

    res.json({
      success: true,
      appointment_id: Number(req.params.id),
      status: req.body.status
    });
  } catch (error) {
    console.error('Status update error:', error);
    res.status(500).json({ error: 'Failed to update appointment status' });
  }
});

// Start server after importing the CSV files
async function start() {
  try {
    await importCsvData();

    app.listen(PORT, process.env.HOST || '127.0.0.1', () => {
      console.log(`DentalCareAI API: http://localhost:${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/api/health`);
      console.log(`Dashboard: http://localhost:${PORT}/api/dashboard`);
      console.log(`Appointments: http://localhost:${PORT}/api/appointments`);
    });
  } catch (error) {
    console.error('Startup failed:', error);
  }
}

start();
