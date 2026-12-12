# DentalCareAI

React/Vite clinic workspace with an Express/SQLite booking engine, Retell-compatible voice tools, and an automatically refreshed doctor schedule.

Start the entire project (backend and frontend):

```powershell
npm run dev
```

The command above starts both servers. For frontend-only troubleshooting:

```powershell
npm run dev:frontend
```

Clinic workspace: http://127.0.0.1:5173/
Doctor schedule: http://127.0.0.1:5173/#doctor

Use Clinic setup to configure actual clinic rules, and Test workflow to exercise booking, information-only calls, declined bookings and callbacks. Test data is separated from live records. Historical patient, billing and reporting features remain accessible through Historical clinic records.

The application does not yet have a connected telephone number. See [VOICE_SETUP.md](VOICE_SETUP.md) for live-call setup, provider tool schemas, deployment boundaries and remaining production requirements.

```powershell
npm test --prefix backend
npm run build
```
