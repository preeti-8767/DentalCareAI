# DentalCareAI: automatic receptionist and doctor handoff

## Run locally

Requires Node 24 (the installed version) and the existing dependencies. No new packages are required.

```powershell
npm run dev
```

The command starts both servers. For frontend-only troubleshooting:

```powershell
npm run dev:frontend
```

Open http://127.0.0.1:5173/. Doctor view: http://127.0.0.1:5173/#doctor.

## What works now

- Clinic rules, current bookings, calls and callback requests persist in SQLite, independently of historical CSV records.
- The doctor list polls the database every five seconds. A successful booking needs no receptionist or doctor approval afterward.
- Availability uses clinic timezone, opening hours, closed weekdays, service duration and existing appointments. Booking checks again inside an immediate SQLite transaction.
- One booking per call, idempotent retries, explicit patient confirmation, and overlapping-appointment protection.
- Information-only and declined calls do not book. Unresolved questions go to a reception callback queue.
- Doctor filtering, date filtering, printable patient list, staff check-in/completion/cancellation.
- Test workflow uses the same engine but a separate test namespace. Test appointments cannot block live slots.

Live calls are NOT connected automatically by installing this code. The local test is a tool integration test, not a voice or LLM simulation. Email and WhatsApp sending are not implemented. Historical imports remain accessible through Historical clinic records and are not treated as current availability.

## Retell connection

1. In Clinic setup, enter the actual clinic information, doctors, hours, services and answers. Check the approval box and save. All doctors currently share the same clinic hours. Do not activate if this does not match their real availability.
2. Copy backend/.env.example to backend/.env. Generate a secret locally using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and put it in VOICE_TOOL_SECRET. Do not put it in a frontend variable. Restart the backend.
3. Make only `/api/reception/agent/*` available through a public HTTPS gateway/reverse proxy. Retell cannot reach localhost. Forward to port 5000. Do not expose the unauthenticated legacy `/api` routes, staff routes, database files, or Vite development server to the internet. Use a private/VPN deployment for the staff app. Remote staff API access additionally requires STAFF_API_TOKEN; the app requests it on an authorization failure and stores it only for the browser session. Set proxy X-Forwarded-For correctly. Local staff trust applies only to loopback requests without a forwarded address and allowed origins.
4. Create an inbound Retell voice agent. Copy backend/retell-agent-prompt.txt into its instructions and choose a supported multilingual voice/model if Hindi and English are needed.
5. Add the custom functions in backend/retell-tools.json. Each function uses POST, the public URL plus its listed path, and header `Authorization: Bearer YOUR_VOICE_TOOL_SECRET`. Keep “Payload: args only” OFF: the server needs the `call.call_id`, `call.transcript`, and `args` envelope. Select Wait for completion, especially for booking. JSON schemas are in the file. No Retell API key is needed by this backend because Retell calls the tools; the provider account holds the model and telephony configuration.
6. Add Retell's end-call function. Bind an inbound number to the agent in Retell. Retell-managed numbers currently cover the US/Canada; for an Indian/local number use a compatible telephony provider/SIP connection. Check availability and requirements with the provider before purchase.
7. Call the number. Ask only for clinic hours and decline booking: no appointment should appear. Call again, request an available appointment and explicitly confirm it: the doctor view should show exactly one record. Retry the tool request: it must return the existing booking.

The UI deliberately does not claim the phone is connected based on a saved secret alone. A real inbound call must be verified. There is no paid account creation, number purchase, outbound dialing or external patient-data transmission performed by this setup.

## Function contract

Requests use `{ "call": { "call_id": "provider-call-id", "transcript": "..." }, "args": { ... } }`. Authorization is a static, timing-safe checked bearer secret configured only in the provider/server. TLS is required outside localhost. This is custom-function header authentication, not Retell webhook-signature verification. Post-call webhooks are not registered or accepted. Call transcripts represent the latest tool invocation, not a guaranteed final recording. Disconnected calls that never invoke finish_call can remain In progress; configure provider-level monitoring before operational launch.

`book_appointment` returns success and the stored booking only after the transaction commits. On 409, the agent must check availability and get fresh patient confirmation. Call IDs cannot be reused across live/test namespaces. One call can create only one booking; changed retries require staff review.

## Verification

```powershell
npm test --prefix backend
npm run build
```

Use Test workflow for fictional confirmed booking, information-only, declined and callback scenarios. Enable Show test records and select the result's visit date in Doctor schedule. Live records remain empty until genuine authorized bookings are made.

## Before real clinic operation

This is a functional local application with a provider integration contract, not an already deployed production service. Staff access control is a shared token/private-network baseline, not individual user accounts. Production deployment still needs individual authentication, backups, retention policy, audit logs, deployment monitoring and provider/account configuration. There is no external calendar synchronization, per-doctor leave calendar, multi-location scheduling, billing integration or automatic email/WhatsApp delivery. Keep existing external schedules synchronized manually until a calendar integration is added; the booking engine only knows its own current bookings.

Provider references: https://docs.retellai.com/build/single-multi-prompt/custom-function and https://docs.retellai.com/deploy/purchase-number.
