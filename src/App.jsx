import ClinicProduct from './ClinicProduct.jsx';
import { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';

const API = '/api';
const NAV = [
  { id: 'Dashboard', icon: '▦' },
  { id: 'Appointments', icon: '▣' },
  { id: 'Patients', icon: '♙' },
  { id: 'Billing', icon: '₹' },
  { id: 'Reports', icon: '▥' },
  { id: 'Settings', icon: '⚙' },
];
const STATUSES = ['Completed', 'No-Show', 'Cancelled'];

function arrayFrom(payload, key) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.[key])) return payload[key];
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.[key])) return payload.data[key];
  return [];
}

function downloadCSV(filename, rows) {
  if (!rows?.length) return;
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(quote).join(','), ...rows.map((row) => headers.map((key) => quote(row[key])).join(','))].join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
}

function fmtMoney(value) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value) || 0);
}
function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtTime(value) {
  if (!value) return '—';
  const raw = String(value);
  if (/\b(am|pm)\b/i.test(raw)) return raw;
  const d = new Date(`2000-01-01T${raw}`);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}
function titleCase(value) {
  return String(value || 'Unknown').replace(/[-_]/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}
function StatusPill({ value }) {
  const cls = String(value || 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return <span className={`status-pill status-${cls}`}>{value || 'Unknown'}</span>;
}
function Icon({ children, className = '' }) { return <span aria-hidden="true" className={`ui-icon ${className}`}>{children}</span>; }
function CardTitle({ title, subtitle, action }) {
  return <div className="card-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>;
}

export default function App() {
  const [page, setPage] = useState('Dashboard');
  const [dashboard, setDashboard] = useState({});
  const [appointments, setAppointments] = useState([]);
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const [query, setQuery] = useState('');
  const [appointmentStatus, setAppointmentStatus] = useState('All statuses');
  const [dateFilter, setDateFilter] = useState('All dates');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [patientVisits, setPatientVisits] = useState([]);
  const [patientBusy, setPatientBusy] = useState(false);
  const [changingId, setChangingId] = useState('');
  const [toast, setToast] = useState('');
  const [profileName, setProfileName] = useState('Dr. Sarah Khan');
  const [clinicName, setClinicName] = useState('DentalCareAI Dental Clinic');
  const [clinicEmail, setClinicEmail] = useState('admin@dentalcareai.demo');
  const [clinicPhone, setClinicPhone] = useState('');
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `Request failed (${response.status})`);
    return payload;
  }, []);

  const loadData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setApiError('');
    try {
      const results = await Promise.allSettled([
        request('/dashboard'), request('/appointments?limit=10000'), request('/patients?limit=10000'),
      ]);
      const [dash, appts, pats] = results;
      const failures = results.filter((r) => r.status === 'rejected');
      if (dash.status === 'fulfilled') {
        const d = dash.value;
        setDashboard(d?.data || d?.dashboard || d || {});
      }
      if (appts.status === 'fulfilled') setAppointments(arrayFrom(appts.value, 'appointments'));
      if (pats.status === 'fulfilled') setPatients(arrayFrom(pats.value, 'patients'));
      if (failures.length) setApiError(failures.map((r) => r.reason?.message || 'API request failed').join(' · '));
    } catch (err) {
      setApiError(err.message || 'Unable to connect to the backend.');
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const filteredAppointments = useMemo(() => {
    const term = query.trim().toLowerCase();
    return appointments.filter((a) => {
      const matchesTerm = [a.appointment_id, a.patient_id, a.service, a.status, a.booking_channel, a.locality]
        .some((v) => String(v || '').toLowerCase().includes(term));
      const matchesStatus = appointmentStatus === 'All statuses' || String(a.status || '').toLowerCase() === appointmentStatus.toLowerCase();
      let matchesDate = true;
      if (dateFilter !== 'All dates' && a.appointment_date) {
        const d = new Date(a.appointment_date);
        if (!Number.isNaN(d.getTime())) {
          const now = new Date();
          if (dateFilter === 'This year') matchesDate = d.getFullYear() === now.getFullYear();
          if (dateFilter === '2025 data') matchesDate = d.getFullYear() === 2025;
        }
      }
      return matchesTerm && matchesStatus && matchesDate;
    });
  }, [appointments, query, appointmentStatus, dateFilter]);

  const uniquePatientCount = patients.length || new Set(appointments.map((a) => a.patient_id).filter(Boolean)).size;
  const completed = appointments.filter((a) => String(a.status).toLowerCase() === 'completed');
  const noShows = appointments.filter((a) => String(a.status).toLowerCase() === 'no-show');
  const cancelled = appointments.filter((a) => String(a.status).toLowerCase() === 'cancelled');
  const revenue = completed.reduce((sum, a) => sum + (Number(a.price_inr) || 0), 0);
  const avgTicket = completed.length ? revenue / completed.length : 0;
  const services = useMemo(() => {
    const counts = {};
    appointments.forEach((a) => { const k = a.service || 'Other'; counts[k] = (counts[k] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [appointments]);
  const maxServiceCount = Math.max(1, ...services.map(([, count]) => count));
  const latestAppointments = [...appointments].sort((a, b) => new Date(b.appointment_date || 0) - new Date(a.appointment_date || 0));
  const recentPatients = patients.slice(0, 5);

  async function openPatient(patientId) {
    if (!patientId) return;
    setSelectedPatient({ patient_id: patientId });
    setPatientVisits([]);
    setPatientBusy(true);
    try {
      const result = await request(`/patients/${encodeURIComponent(patientId)}`);
      const p = result?.patient || result?.data?.patient || result?.data || result;
      const visits = result?.appointments || result?.history || result?.data?.appointments || p?.appointments || p?.history || [];
      setSelectedPatient(p);
      setPatientVisits(Array.isArray(visits) ? visits : appointments.filter((a) => String(a.patient_id) === String(patientId)));
    } catch (err) {
      const p = patients.find((item) => String(item.patient_id) === String(patientId));
      setSelectedPatient(p || { patient_id: patientId });
      setPatientVisits(appointments.filter((a) => String(a.patient_id) === String(patientId)));
      setToast(`Showing available records. ${err.message}`);
    } finally { setPatientBusy(false); }
  }

  async function changeStatus(appointmentId, status) {
    if (!appointmentId) return;
    setChangingId(appointmentId);
    try {
      await request(`/appointments/${encodeURIComponent(appointmentId)}/status`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      });
      await loadData(true);
      setToast(`Appointment status updated to ${status}.`);
      if (selectedPatient?.patient_id) await openPatient(selectedPatient.patient_id);
    } catch (err) {
      setToast(`Could not update status: ${err.message}`);
    } finally { setChangingId(''); }
  }

  function goTo(nextPage) { setPage(nextPage); setMobileNav(false); setQuery(''); }
  function patientLabel(p) { return p?.patient_name || p?.name || p?.patient_id || 'Patient record'; }

  function downloadPatientPDF(patient, visits) {
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) {
      setToast('Please allow pop-ups to create the patient PDF.');
      return;
    }
    const escapeHtml = (value) => String(value ?? '—').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
    const safe = (value) => escapeHtml(value || '—');
    const sortedVisits = [...(visits || [])].sort((a, b) => new Date(a.appointment_date || 0) - new Date(b.appointment_date || 0));
    const done = sortedVisits.filter((v) => String(v.status || '').toLowerCase() === 'completed');
    const charges = done.reduce((sum, v) => sum + (Number(v.price_inr) || 0), 0);
    const rows = sortedVisits.map((visit) => `<tr>
      <td>${safe(visit.appointment_id)}</td><td>${safe(fmtDate(visit.appointment_date))}</td>
      <td>${safe(fmtTime(visit.hour_slot || visit.time_slot))}</td><td>${safe(visit.service || 'Dental appointment')}</td>
      <td>${safe(visit.status)}</td><td class="money">${safe(fmtMoney(visit.price_inr))}</td>
    </tr>`).join('');
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Patient Report - ${safe(patient.patient_id)}</title>
      <style>
        *{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#1c2e42;margin:0;padding:34px;font-size:12px;line-height:1.45}
        .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #2477c8;padding-bottom:18px;margin-bottom:22px}
        .brand{color:#2477c8;font-size:21px;font-weight:800;letter-spacing:-.4px}.muted{color:#687b8f}.eyebrow{font-size:10px;letter-spacing:1.4px;color:#2477c8;font-weight:bold;margin-bottom:5px}
        h1{font-size:24px;margin:5px 0}.clinic{text-align:right}.section{font-size:15px;margin:23px 0 10px;color:#1c3c5d}
        .info{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.item{border:1px solid #dce6ef;border-radius:7px;padding:10px}.item span{display:block;color:#687b8f;font-size:10px;margin-bottom:4px}.item strong{font-size:12px;overflow-wrap:anywhere}
        .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:12px}.stat{background:#eff7ff;border:1px solid #dcecff;border-radius:7px;padding:12px}.stat span{display:block;color:#687b8f;font-size:10px}.stat strong{display:block;font-size:17px;color:#1e5f9f;margin-top:4px}
        table{width:100%;border-collapse:collapse;margin-top:8px;font-size:10px}th{background:#edf5fc;color:#244663;text-align:left}th,td{padding:9px 7px;border:1px solid #dce6ef;vertical-align:top}.money{text-align:right;white-space:nowrap}
        .note{margin-top:22px;padding:10px;background:#f5f8fb;border-radius:5px;color:#607487;font-size:10px}.footer{margin-top:25px;border-top:1px solid #dce6ef;padding-top:10px;color:#74879a;font-size:10px;display:flex;justify-content:space-between}
        @page{size:A4;margin:12mm}@media print{body{padding:0}.no-print{display:none}}
      </style></head><body>
      <div class="top"><div><div class="brand">✚ DentalCareAI</div><div class="muted">Patient visit report</div></div><div class="clinic"><strong>${safe(clinicName)}</strong><div class="muted">Prepared by ${safe(profileName)}</div><div class="muted">Generated ${safe(new Date().toLocaleDateString('en-IN'))}</div></div></div>
      <div class="eyebrow">INDIVIDUAL PATIENT REPORT</div><h1>${safe(patientLabel(patient))}</h1><div class="muted">Patient ID: ${safe(patient.patient_id)}</div>
      <h2 class="section">Patient information</h2><div class="info">
        <div class="item"><span>Patient ID</span><strong>${safe(patient.patient_id)}</strong></div>
        <div class="item"><span>Age group</span><strong>${safe(patient.age_bracket)}</strong></div>
        <div class="item"><span>Gender</span><strong>${safe(patient.gender)}</strong></div>
        <div class="item"><span>Locality</span><strong>${safe(patient.locality)}</strong></div>
        <div class="item"><span>Acquisition channel</span><strong>${safe(patient.acquisition_channel)}</strong></div>
        <div class="item"><span>First visit date</span><strong>${safe(fmtDate(patient.first_visit_date))}</strong></div>
      </div>
      <h2 class="section">Visit summary</h2><div class="stats">
        <div class="stat"><span>Total appointments</span><strong>${sortedVisits.length}</strong></div>
        <div class="stat"><span>Completed visits</span><strong>${done.length}</strong></div>
        <div class="stat"><span>Completed visit charges</span><strong>${safe(fmtMoney(charges))}</strong></div>
      </div>
      <h2 class="section">Appointment history</h2>
      ${sortedVisits.length ? `<table><thead><tr><th>Appointment ID</th><th>Date</th><th>Time</th><th>Service</th><th>Status</th><th>Charge</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">No appointment history is available for this patient in the current records.</p>'}
      <div class="note">This report contains only information available in the current dataset. It does not include clinical notes, diagnoses, prescriptions or procedures unless those details exist in the source records. Historical demonstration data — verify information before using for clinical decisions.</div>
      <div class="footer"><span>DentalCareAI · Clinic management workspace</span><span>Confidential patient record</span></div>
      <script>window.onload=()=>{setTimeout(()=>{window.focus();window.print()},350)};</script></body></html>`);
    printWindow.document.close();
  }

  if (page === 'Dashboard') return <ClinicProduct onLegacy={() => goTo('Appointments')} />;

  return (
    <div className="dc-app">
      <aside className={`dc-sidebar ${mobileNav ? 'dc-sidebar-open' : ''}`}>
        <div className="dc-brand"><div className="dc-brand-mark"><span>✚</span></div><div><strong>DentalCare<span>AI</span></strong><small>SMART DENTAL CARE</small></div><button className="dc-mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu">×</button></div>
        <div className="dc-nav-label">WORKSPACE</div>
        <nav className="dc-nav">
          {NAV.map((item) => <button key={item.id} className={`dc-nav-item ${page === item.id ? 'active' : ''}`} onClick={() => goTo(item.id)}><span className="dc-nav-icon">{item.icon}</span><span>{item.id}</span>{item.id === 'Appointments' && <span className="dc-nav-count">{appointments.length.toLocaleString('en-IN')}</span>}</button>)}
        </nav>
        <div className="dc-sidebar-spacer" />
        <div className="dc-sidebar-promo"><div className="dc-promo-art">✧</div><strong>Better smiles.<br />Smarter care.</strong><p>One place for your clinic operations.</p></div>
        <div className="dc-profile-mini"><div className="dc-avatar dc-avatar-doctor">SK</div><div className="dc-profile-copy"><strong>{profileName}</strong><small>Clinic Administrator</small></div><button title="Open settings" onClick={() => goTo('Settings')}>⌄</button></div>
      </aside>
      {mobileNav && <button className="dc-mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}

      <main className="dc-main">
        <header className="dc-topbar">
          <button className="dc-menu-toggle" onClick={() => setMobileNav(true)} aria-label="Open navigation">☰</button>
          <div className="dc-global-search"><span>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search patients, appointments, services..." aria-label="Search" />{query && <button onClick={() => setQuery('')} aria-label="Clear search">×</button>}</div>
          <div className="dc-top-actions"><button className={`dc-icon-button ${noticeOpen ? 'selected' : ''}`} onClick={() => setNoticeOpen((v) => !v)} aria-label="Notifications">♧<i /></button><div className="dc-top-divider" /><button className="dc-top-profile" onClick={() => goTo('Settings')}><div className="dc-avatar dc-avatar-doctor">SK</div><span><strong>{profileName}</strong><small>Clinic Administrator</small></span><b>⌄</b></button></div>
        </header>
        {noticeOpen && <div className="dc-notice-popover"><strong>Notifications</strong><p>{apiError ? 'Backend connection needs attention.' : 'You’re all caught up.'}</p>{apiError && <small>{apiError}</small>}</div>}

        <div className="dc-page-wrap">
          <div className="dc-page-heading"><div><div className="dc-breadcrumb">Workspace <span>/</span> {page}</div><h1>{page === 'Dashboard' ? 'Clinic overview' : page}</h1><p>{({ Dashboard: 'A clear view of your clinic performance and daily operations.', Appointments: 'Manage bookings, visit status and patient appointments.', Patients: 'Explore patient records and their appointment history.', Billing: 'Review appointment charges and billing summaries.', Reports: 'Understand clinic activity with clear performance insights.', Settings: 'Manage your clinic profile and dashboard preferences.' })[page]}</p></div><div className="dc-heading-actions"><span className={`dc-connection ${apiError ? 'is-error' : ''}`}><i />{loading ? 'Connecting' : apiError ? 'Check connection' : 'Backend connected'}</span><button className="dc-button dc-button-secondary" onClick={() => loadData()} disabled={loading}><span>↻</span> Refresh</button></div></div>
          {apiError && <div className="dc-error"><strong>Backend notice</strong><span>{apiError}. Make sure your Express server is running on port 5000 and the API routes are available.</span><button onClick={() => setApiError('')}>×</button></div>}

          {page === 'Dashboard' && <>
            <section className="dc-welcome-strip"><div><span className="dc-eyebrow">DENTALCAREAI · ADMIN CONSOLE</span><h2>Clinic operations, all in one place.</h2><p>Review appointments, patient activity and completed-visit revenue at a glance.</p></div><div className="dc-welcome-symbol">✚</div><div className="dc-welcome-orb" /></section>
            <section className="dc-stat-grid">
              <StatCard label="Total appointments" value={dashboard.totalAppointments ?? appointments.length} icon="▣" tone="blue" note="Records in your dataset" />
              <StatCard label="Patient records" value={dashboard.totalPatients ?? uniquePatientCount} icon="♙" tone="violet" note="Unique clinic patients" />
              <StatCard label="Completed visits" value={dashboard.completedAppointments ?? completed.length} icon="✓" tone="mint" note={`${appointments.length ? Math.round(completed.length / appointments.length * 100) : 0}% of loaded appointments`} />
              <StatCard label="Completed revenue" value={fmtMoney(dashboard.totalRevenue ?? revenue)} icon="₹" tone="sky" note="Based on completed visits" />
            </section>
            <section className="dc-dashboard-grid">
              <div className="dc-card dc-overview-card"><CardTitle title="Appointment overview" subtitle="Status distribution across loaded records" action={<span className="dc-live-label"><i /> DATA SUMMARY</span>} /><div className="dc-chart-legend"><span><i className="legend-blue" />Completed</span><span><i className="legend-mint" />No-show</span><span><i className="legend-rose" />Cancelled</span></div><div className="dc-bar-chart"><div className="dc-chart-y"><span>{Math.max(1, appointments.length)}</span><span>{Math.round(appointments.length * .75)}</span><span>{Math.round(appointments.length * .5)}</span><span>{Math.round(appointments.length * .25)}</span><span>0</span></div><div className="dc-bars-area"><div className="dc-grid-line" /><div className="dc-grid-line" /><div className="dc-grid-line" /><div className="dc-grid-line" /><div className="dc-bars"><Bar label="Completed" value={completed.length} total={appointments.length} tone="blue" /><Bar label="No-show" value={noShows.length} total={appointments.length} tone="mint" /><Bar label="Cancelled" value={cancelled.length} total={appointments.length} tone="rose" /></div></div></div><div className="dc-chart-footnote">Counts are calculated from the appointment records returned by your API.</div></div>
              <div className="dc-card dc-service-card"><CardTitle title="Popular services" subtitle="Most frequent appointment types" /><div className="dc-service-list">{services.length ? services.map(([name, count], i) => <div className="dc-service-row" key={name}><div className={`dc-service-dot service-dot-${i}`} /><div className="dc-service-name"><span>{name}</span><div className="dc-progress-track"><div className={`dc-progress-fill fill-${i}`} style={{ width: `${count / maxServiceCount * 100}%` }} /></div></div><strong>{count}</strong></div>) : <Empty message="Service breakdown appears when appointment data is available." />}</div><div className="dc-service-footer"><span>Total loaded appointments</span><strong>{appointments.length.toLocaleString('en-IN')}</strong></div></div>
            </section>
            <section className="dc-dashboard-grid dc-lower-grid"><div className="dc-card dc-table-card"><CardTitle title="Recent appointments" subtitle="Latest records from your clinic database" action={<button className="dc-link-button" onClick={() => goTo('Appointments')}>View all <span>→</span></button>} /><AppointmentTable rows={latestAppointments.slice(0, 6)} onPatient={openPatient} onStatus={changeStatus} changingId={changingId} loading={loading} compact /></div><div className="dc-right-stack"><div className="dc-card dc-schedule-card"><CardTitle title="Clinic snapshot" subtitle="Quick operational indicators" /><Snapshot label="No-show appointments" value={noShows.length} tone="amber" /><Snapshot label="Cancelled appointments" value={cancelled.length} tone="rose" /><Snapshot label="Average completed visit" value={fmtMoney(avgTicket)} tone="blue" /><button className="dc-wide-button" onClick={() => goTo('Reports')}>Explore reports <span>→</span></button></div><div className="dc-card dc-quick-card"><CardTitle title="Quick actions" subtitle="Jump into common tasks" /><QuickAction icon="▣" title="Manage appointments" onClick={() => goTo('Appointments')} /><QuickAction icon="♙" title="Find a patient" onClick={() => goTo('Patients')} /><QuickAction icon="₹" title="Review billing" onClick={() => goTo('Billing')} /><QuickAction icon="▥" title="Open reports" onClick={() => goTo('Reports')} /></div></div></section>
            <div className="dc-footnote"><span>DentalCareAI · Clinic business automation</span><span>Historical demonstration dataset · Not live patient records</span></div>
          </>}

          {page === 'Appointments' && <section className="dc-card dc-full-card"><CardTitle title="Appointment management" subtitle={`${appointments.length.toLocaleString('en-IN')} appointment records returned by the backend`} action={<button className="dc-button dc-button-primary" onClick={() => downloadCSV('DentalCareAI-all-appointments.csv', filteredAppointments)}>↓ Download appointments</button>} /><div className="dc-filter-row"><div className="dc-filter-search"><span>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search patient ID, service or appointment ID" /></div><select value={appointmentStatus} onChange={(e) => setAppointmentStatus(e.target.value)} aria-label="Filter by status"><option>All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select><select value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} aria-label="Filter by date"><option>All dates</option><option>2025 data</option><option>This year</option></select></div><AppointmentTable rows={filteredAppointments} onPatient={openPatient} onStatus={changeStatus} changingId={changingId} loading={loading} /><div className="dc-table-footer">Showing {filteredAppointments.length.toLocaleString('en-IN')} of {appointments.length.toLocaleString('en-IN')} returned appointments. Use the download button to export the current filtered list.</div></section>}

          {page === 'Patients' && <section className="dc-card dc-full-card"><CardTitle title="Patient directory" subtitle={`${patients.length.toLocaleString('en-IN')} patient records returned by the backend · Select any row for full history`} action={<button className="dc-button dc-button-primary" onClick={() => downloadCSV('DentalCareAI-all-patients.csv', patients)}>↓ Download patient records</button>} /><div className="dc-filter-row"><div className="dc-filter-search"><span>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search patient ID, locality or channel" /></div></div><div className="dc-table-scroll"><table className="dc-table"><thead><tr><th>Patient record</th><th>Age group</th><th>Gender</th><th>Locality</th><th>Acquisition channel</th><th>First visit</th><th /></tr></thead><tbody>{patients.filter((p) => [p.patient_id, p.locality, p.gender, p.acquisition_channel].some((v) => String(v || '').toLowerCase().includes(query.toLowerCase()))).map((p) => <tr key={p.patient_id} className="dc-click-row" onClick={() => openPatient(p.patient_id)}><td><div className="dc-patient-cell"><div className="dc-avatar">{String(p.patient_id || 'P').slice(-2)}</div><div><strong>{patientLabel(p)}</strong><small>Patient ID · {p.patient_id}</small></div></div></td><td>{p.age_bracket || '—'}</td><td>{p.gender || '—'}</td><td>{p.locality || '—'}</td><td>{p.acquisition_channel || '—'}</td><td>{fmtDate(p.first_visit_date)}</td><td><button className="dc-row-arrow" onClick={(e) => { e.stopPropagation(); openPatient(p.patient_id); }}>↗</button></td></tr>)}</tbody></table>{!loading && !patients.length && <Empty message="No patient records returned. Check GET /api/patients." />}</div></section>}

          {page === 'Billing' && <><section className="dc-stat-grid dc-billing-stats"><StatCard label="Completed revenue" value={fmtMoney(revenue)} icon="₹" tone="mint" note="Sum of completed appointment prices" /><StatCard label="Completed invoices" value={completed.length} icon="▤" tone="blue" note="Completed appointments only" /><StatCard label="Average visit value" value={fmtMoney(avgTicket)} icon="↗" tone="violet" note="Revenue divided by completed visits" /><StatCard label="Other statuses" value={noShows.length + cancelled.length} icon="◷" tone="amber" note="No-show and cancelled records" /></section><section className="dc-card dc-full-card"><CardTitle title="Billing ledger" subtitle="Appointment charges derived from the historical dataset" action={<span className="dc-data-tag">READ-ONLY SUMMARY</span>} /><div className="dc-info-banner"><span>ⓘ</span><p>This dataset contains appointment prices, but does not store invoices, payment receipts or payment status. Amounts below are appointment charges; completed revenue is calculated from records marked Completed.</p></div><div className="dc-filter-row"><div className="dc-filter-search"><span>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search appointment or patient ID" /></div><select value={appointmentStatus} onChange={(e) => setAppointmentStatus(e.target.value)}><option>All statuses</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></div><div className="dc-table-scroll"><table className="dc-table"><thead><tr><th>Appointment ID</th><th>Patient ID</th><th>Appointment date</th><th>Service</th><th>Appointment charge</th><th>Visit status</th></tr></thead><tbody>{filteredAppointments.map((a, i) => <tr key={a.appointment_id || i}><td><strong>{a.appointment_id || '—'}</strong></td><td><button className="dc-text-link" onClick={() => openPatient(a.patient_id)}>{a.patient_id || '—'}</button></td><td>{fmtDate(a.appointment_date)}</td><td>{a.service || '—'}</td><td className="dc-amount">{fmtMoney(a.price_inr)}</td><td><StatusPill value={a.status} /></td></tr>)}</tbody></table>{!loading && !filteredAppointments.length && <Empty message="No billing records match these filters." />}</div></section></>}

          {page === 'Reports' && <>
            <section className="dc-welcome-strip"><div><span className="dc-eyebrow">CLINIC PERFORMANCE REPORT</span><h2>Overall clinic activity</h2><p>Exportable summary of appointment outcomes, service demand and completed-visit charges.</p></div><div className="dc-welcome-symbol">▥</div><div className="dc-welcome-orb" /></section>
            <section className="dc-stat-grid"><StatCard label="Total appointments" value={appointments.length.toLocaleString('en-IN')} icon="▣" tone="blue" note="Records returned by the API" /><StatCard label="Unique patients" value={uniquePatientCount.toLocaleString('en-IN')} icon="♙" tone="violet" note="Patient directory records" /><StatCard label="Completed visits" value={completed.length.toLocaleString('en-IN')} icon="✓" tone="mint" note={`${appointments.length ? Math.round(completed.length / appointments.length * 100) : 0}% of returned appointments`} /><StatCard label="Completed charges" value={fmtMoney(revenue)} icon="₹" tone="sky" note="Sum of completed appointment charges" /></section>
            <section className="dc-report-grid"><div className="dc-card"><CardTitle title="Appointment outcomes" subtitle="All returned appointment records" />{[['Completed', completed.length, 'blue'], ['No-show', noShows.length, 'amber'], ['Cancelled', cancelled.length, 'rose']].map(([name, value, tone]) => <div className="dc-report-row" key={name}><div><span>{name}</span><strong>{value.toLocaleString('en-IN')}</strong></div><div className="dc-report-track"><div className={`dc-report-fill ${tone}`} style={{ width: `${appointments.length ? value / appointments.length * 100 : 0}%` }} /></div><small>{appointments.length ? Math.round(value / appointments.length * 100) : 0}%</small></div>)}</div><div className="dc-card"><CardTitle title="Service demand" subtitle="Appointments by dental service" />{services.length ? services.map(([name, count], i) => <div className="dc-report-row" key={name}><div><span>{name}</span><strong>{count.toLocaleString('en-IN')}</strong></div><div className="dc-report-track"><div className={`dc-report-fill service-fill-${i}`} style={{ width: `${count / maxServiceCount * 100}%` }} /></div><small>{appointments.length ? Math.round(count / appointments.length * 100) : 0}%</small></div>) : <Empty message="No service data available." />}</div></section>
            <section className="dc-card dc-full-card"><CardTitle title="Download clinic report" subtitle="Create a spreadsheet-friendly overall report for offline review" action={<button className="dc-button dc-button-primary" onClick={() => downloadCSV('DentalCareAI-overall-clinic-report.csv', [{ metric: 'Total appointments', value: appointments.length }, { metric: 'Total patient records', value: patients.length }, { metric: 'Completed visits', value: completed.length }, { metric: 'No-show appointments', value: noShows.length }, { metric: 'Cancelled appointments', value: cancelled.length }, { metric: 'Completion rate (%)', value: appointments.length ? Math.round(completed.length / appointments.length * 100) : 0 }, { metric: 'Completed visit charges (INR)', value: revenue }, { metric: 'Average completed visit charge (INR)', value: Math.round(avgTicket) }, ...services.map(([service, count]) => ({ metric: `Service: ${service}`, value: count }))])}>↓ Download overall report (CSV)</button>} /><div className="dc-report-summary-grid"><div><span>Patient records returned</span><strong>{patients.length.toLocaleString('en-IN')}</strong></div><div><span>Average completed visit charge</span><strong>{fmtMoney(avgTicket)}</strong></div><div><span>No-show + cancelled</span><strong>{(cancelled.length + noShows.length).toLocaleString('en-IN')}</strong></div></div><div className="dc-info-banner"><span>ⓘ</span><p>The report is calculated from the records returned by your backend. The frontend now requests up to 10,000 records, but if the backend itself enforces a smaller limit, its API routes must also be updated to return the complete database. This dataset is historical demonstration data.</p></div><div className="dc-report-actions"><button className="dc-button dc-button-secondary" onClick={() => loadData()} disabled={loading}>↻ Refresh all data</button><button className="dc-button dc-button-secondary" onClick={() => window.print()}>Print / Save as PDF</button></div></section>
          </>}

          {page === 'Settings' && <section className="dc-settings-layout"><div className="dc-card dc-settings-card"><CardTitle title="Clinic profile" subtitle="Update the information shown in this admin interface" /><div className="dc-settings-profile"><div className="dc-avatar dc-avatar-large">SK</div><div><strong>{profileName}</strong><p>Clinic Administrator · Demo profile</p></div></div><form onSubmit={(e) => { e.preventDefault(); setSettingsSaved(true); setToast('Profile changes applied in this session.'); }} className="dc-settings-form"><label>Doctor / administrator name<input value={profileName} onChange={(e) => { setProfileName(e.target.value); setSettingsSaved(false); }} required /></label><label>Clinic name<input value={clinicName} onChange={(e) => { setClinicName(e.target.value); setSettingsSaved(false); }} required /></label><label>Contact email<input type="email" value={clinicEmail} onChange={(e) => { setClinicEmail(e.target.value); setSettingsSaved(false); }} /></label><label>Contact phone<input type="tel" inputMode="numeric" autoComplete="tel-national" value={clinicPhone} onChange={(e) => { setClinicPhone(e.target.value.replace(/\D/g, "").slice(0, 10)); setSettingsSaved(false); }} pattern="[1-9][0-9]{9}" title="Enter a 10-digit phone number starting with a digit from 1 to 9." maxLength={10} placeholder="10-digit phone number (optional)" /></label><div className="dc-settings-note">These settings currently stay in this browser session only. Persistent clinic settings require a backend settings endpoint.</div><button className="dc-button dc-button-primary" type="submit">Save preferences</button>{settingsSaved && <span className="dc-saved-note">✓ Changes applied for this session</span>}</form></div><div className="dc-card dc-settings-card"><CardTitle title="System information" subtitle="Current data connection" /><div className="dc-system-list"><div><span>Application</span><strong>DentalCareAI</strong></div><div><span>API base URL</span><strong>localhost:5000/api</strong></div><div><span>Connection</span><StatusPill value={apiError ? 'Needs attention' : loading ? 'Connecting' : 'Connected'} /></div><div><span>Dataset type</span><strong>Historical demo records</strong></div><div><span>Patient identifiers</span><strong>Anonymous IDs</strong></div></div><button className="dc-button dc-button-secondary dc-system-refresh" onClick={() => loadData()} disabled={loading}>Test / reload connection ↻</button></div></section>}
          <footer className="dc-footer"><span>© DentalCareAI · Clinic management workspace</span><span>Historical demonstration data · Not live patient records</span></footer>
        </div>
      </main>

      {selectedPatient && <div className="dc-drawer-backdrop" onClick={() => setSelectedPatient(null)}><aside className="dc-patient-drawer" onClick={(e) => e.stopPropagation()}><div className="dc-drawer-header"><div><span className="dc-eyebrow">PATIENT RECORD</span><h2>{patientLabel(selectedPatient)}</h2><p>Patient ID: {selectedPatient.patient_id || '—'}</p></div><button className="dc-close-button" onClick={() => setSelectedPatient(null)} aria-label="Close patient details">×</button></div>{patientBusy ? <Empty message="Loading patient information…" /> : <><div className="dc-drawer-section-title">Patient information</div><div className="dc-patient-info-grid"><Info label="Age group" value={selectedPatient.age_bracket} /><Info label="Gender" value={selectedPatient.gender} /><Info label="Locality" value={selectedPatient.locality} /><Info label="Acquisition channel" value={selectedPatient.acquisition_channel} /><Info label="First visit" value={fmtDate(selectedPatient.first_visit_date)} /></div><div className="dc-drawer-history-head"><div><h3>Appointment history</h3><p>Visits linked to this patient ID</p></div><div className="dc-drawer-actions"><span className="dc-data-tag">{patientVisits.length} VISITS</span><button className="dc-button dc-button-primary" onClick={() => downloadPatientPDF(selectedPatient, patientVisits)}>↓ Download patient PDF</button><button className="dc-button dc-button-secondary" onClick={() => downloadCSV(`patient-${selectedPatient.patient_id}-history.csv`, [{ field: 'Patient ID', value: selectedPatient.patient_id }, { field: 'Age group', value: selectedPatient.age_bracket }, { field: 'Gender', value: selectedPatient.gender }, { field: 'Locality', value: selectedPatient.locality }, { field: 'First visit', value: selectedPatient.first_visit_date }, ...patientVisits.map((a) => ({ appointment_id: a.appointment_id, patient_id: a.patient_id, appointment_date: a.appointment_date, time: a.hour_slot || a.time_slot, service: a.service, status: a.status, price_inr: a.price_inr, booking_channel: a.booking_channel }))])}>↓ CSV history</button></div></div>{patientVisits.length ? <div className="dc-history-list">{patientVisits.map((a, i) => <div className="dc-history-item" key={a.appointment_id || i}><div className="dc-history-dot" /><div className="dc-history-body"><div><strong>{a.service || 'Dental appointment'}</strong><StatusPill value={a.status} /></div><p>{fmtDate(a.appointment_date)} · {fmtTime(a.hour_slot || a.time_slot)}</p><div className="dc-history-meta"><span>{a.appointment_id || 'Appointment'}</span><strong>{fmtMoney(a.price_inr)}</strong></div></div></div>)}</div> : <Empty message="No visit history was returned by the API for this patient." />}</>}</aside></div>}
      {toast && <div className="dc-toast" role="status"><span>✓</span>{toast}<button onClick={() => setToast('')} aria-label="Dismiss">×</button></div>}
    </div>
  );
}

function StatCard({ label, value, icon, tone, note }) {
  return <div className="dc-stat-card"><div className={`dc-stat-icon tone-${tone}`}>{icon}</div><div className="dc-stat-label">{label}</div><div className="dc-stat-value">{value ?? '—'}</div><div className="dc-stat-note">{note}</div><div className={`dc-stat-decoration decoration-${tone}`} /></div>;
}
function Bar({ label, value, total, tone }) {
  const percent = total ? Math.max(value ? 4 : 0, value / total * 100) : 0;
  return <div className="dc-bar-column"><div className="dc-bar-value">{value}</div><div className="dc-bar-track"><div className={`dc-bar-fill bar-${tone}`} style={{ height: `${percent}%` }} /></div><span>{label}</span></div>;
}
function Snapshot({ label, value, tone }) { return <div className="dc-snapshot-row"><span className={`dc-snapshot-icon snapshot-${tone}`}>{tone === 'amber' ? '◷' : tone === 'rose' ? '×' : '₹'}</span><span>{label}</span><strong>{value}</strong></div>; }
function QuickAction({ icon, title, onClick }) { return <button className="dc-quick-action" onClick={onClick}><span>{icon}</span><strong>{title}</strong><b>›</b></button>; }
function Info({ label, value }) { return <div className="dc-info-item"><span>{label}</span><strong>{value || '—'}</strong></div>; }
function Empty({ message }) { return <div className="dc-empty"><span>◇</span><p>{message}</p></div>; }
function AppointmentTable({ rows, onPatient, onStatus, changingId, loading, compact = false }) {
  return <div className="dc-table-scroll"><table className="dc-table"><thead><tr><th>Appointment</th><th>Patient ID</th><th>Date / time</th><th>Service</th><th>Charge</th><th>Status</th><th>Update</th></tr></thead><tbody>{rows.map((a, i) => <tr key={a.appointment_id || i}><td><strong>{a.appointment_id || '—'}</strong></td><td><button className="dc-text-link" onClick={() => onPatient(a.patient_id)}>{a.patient_id || '—'}</button></td><td><span>{fmtDate(a.appointment_date)}</span><small className="dc-cell-subtext">{fmtTime(a.hour_slot || a.time_slot)}</small></td><td>{a.service || '—'}</td><td>{fmtMoney(a.price_inr)}</td><td><StatusPill value={a.status} /></td><td><select className="dc-status-select" aria-label={`Update status for ${a.appointment_id}`} value={a.status || ''} disabled={changingId === a.appointment_id} onChange={(e) => onStatus(a.appointment_id, e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></td></tr>)}</tbody></table>{loading && <Empty message="Loading records from the backend…" />}{!loading && !rows.length && <Empty message="No records match your filters." />}{compact && rows.length > 0 && <div className="dc-compact-table-note">Select a patient ID to open the patient record.</div>}</div>;
}
