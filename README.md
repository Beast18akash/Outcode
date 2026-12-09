# Outcode

Outcode is a coding-practice application where users solve admin-created programming problems and receive asynchronous Judge0 verdicts.

Live: https://code-arena-five-kohl.vercel.app

## Features

- Admin-created problems with validation before they are saved
- Monaco editor for JavaScript, Python, and Java
- Asynchronous submissions with accepted, wrong-answer, compilation, runtime, time-limit, and judge-error verdicts
- Per-problem recent submission history and a profile page with solved-problem and submission statistics
- Per-problem countdown and stopwatch timer
- Light, dark, and system themes

## Tech stack

| Technology | Version |
| --- | --- |
| Next.js | 16.3.5 |
| React / React DOM | 19.2.8 |
| TypeScript | 5 |
| Prisma / Prisma Client | 7.10.0 |
| PostgreSQL driver (`pg`) | 8.23.0 |
| Clerk | 7.9.4 |
| Monaco React integration | 4.7.0 |
| Zod | 4.6.5 |
| Axios | 1.20.0 |

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|POST /api/submissions| A[Next.js API]
  A -->|create Submission + SubmissionJob| D[(PostgreSQL)]
  W[Worker] -->|claim job| D
  W -->|execute submission| J[Judge0]
  J -->|verdict and output| W
  W -->|write result| D
  B -->|poll GET /api/submissions| A
  A -->|read owned submission| D
```

## How judging works

`POST /api/submissions` creates a `Submission` and a `SubmissionJob` in one database transaction. The worker claims one eligible job with `FOR UPDATE SKIP LOCKED`, increments its attempt count, assigns a UUID lock token, and grants a 180-second lease.

While Judge0 executes the test cases, the worker renews the lease every 60 seconds. Completion, rejection, and retry transitions all require the job to still be `RUNNING`, to have the same lock token, and to have an unexpired lease, so a worker that has lost ownership cannot write a result.

Infrastructure failures retry while attempts remain. The delay is exponential: 5 seconds × 2^(attempt − 1), capped at 300 seconds. The default maximum is three attempts; an exhausted job becomes `DEAD`, and its submission becomes `FAILED` with `JUDGE_ERROR`. Every 60 seconds, the worker also recovers eligible jobs whose attempts are already exhausted (including expired running leases), in batches of up to 100.

## Security and design decisions

- The server checks the database role for `ADMIN` before creating, editing, or deleting problems.
- The problem page selects only display-safe fields; hidden test cases and reference solutions are not selected or sent to the browser.
- `GET /api/submissions` queries by both the submission ID and the signed-in user's database ID, so a result is readable only by its owner.
- Before a problem is created or updated, reference solutions run against its test cases through Judge0.
- `JUDGE0_URL` must be HTTPS, cannot contain credentials, and cannot use port 2359.
- Problem payloads are validated with Zod before create and update operations.

## Data model

| Model | Purpose |
| --- | --- |
| `User` | Clerk-linked user, profile data, and role |
| `Problem` | Problem content, public examples and snippets, hidden test cases, and reference solutions |
| `Submission` | User source code, status, verdict, score, and latest stored output |
| `SubmissionJob` | Durable queue job, attempt state, lease, lock token, and test-case snapshot |

| Enum | Values |
| --- | --- |
| `UserRole` | `USER`, `ADMIN` |
| `Difficulty` | `EASY`, `MEDIUM`, `HARD` |
| `SubmissionStatus` | `PENDING`, `COMPLETED`, `FAILED` |
| `SubmissionJobStatus` | `PENDING`, `RUNNING`, `RETRY_WAIT`, `SUCCEEDED`, `DEAD` |
| `SubmissionVerdict` | `ACCEPTED`, `WRONG_ANSWER`, `COMPILATION_ERROR`, `RUNTIME_ERROR`, `TIME_LIMIT_EXCEEDED`, `JUDGE_ERROR` |

## API reference

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/create-problem` | Admin | Validate reference solutions and create a problem |
| `POST` | `/api/submissions` | Signed-in | Queue a submission for a supported language |
| `GET` | `/api/submissions?submissionId=…` | Signed-in owner | Read the caller's submission result/status |
| `PATCH` | `/api/problems/:problemId` | Admin | Validate and update a problem |
| `DELETE` | `/api/problems/:problemId` | Admin | Delete a problem |

## Getting started

Prerequisites: Node.js, npm, PostgreSQL (or a Neon PostgreSQL database), a Clerk application, and a reachable Judge0 API.

```bash
git clone <your-repository-url>
cd Outcode
npm install
copy .env.example .env
```

Fill in `.env` with your database, Clerk, and Judge0 values. `JUDGE0_URL` must be an HTTPS reverse-proxy URL without credentials and must not use port 2359.

Apply the committed Prisma migrations, then start the web app:

```bash
npx prisma migrate deploy
npm run dev
```

Build and start the separate worker in another terminal:

```bash
npm run worker:build
npm run worker:start
```

The worker is a long-running process. It must be running for queued submissions to leave `PENDING`.

## Running the worker with Docker

Create `.env.worker` from `.env.worker.example`, then fill in the worker's database and Judge0 values. Build and start the worker with Docker:

```bash
docker compose -f docker-compose.worker.yml build
docker compose -f docker-compose.worker.yml up -d
```

View logs or stop the worker with:

```bash
docker compose -f docker-compose.worker.yml logs -f
docker compose -f docker-compose.worker.yml down
```

Do not run this worker against the same database as development work unless that is intentional.

### Wake mode

Wake mode lets an authenticated HTTP signal prompt the worker to check its database-backed queue. It is off without `WORKER_WAKE_TOKEN`; when enabled, the worker still performs a six-hour safety poll by default.

The web app can ring the worker after a successful submission or an eligible pending status check when `WORKER_WAKE_URL` and `WORKER_WAKE_TOKEN` are configured. The bell is only a hint: the worker always reads the database queue before processing work.

New users default to the `USER` role. To grant admin access, manually update that user's `role` column in the database to `ADMIN`.

## Deployment

The web app is deployed on Vercel. Vercel cannot host this long-running worker process, so run the worker on a separate host.

Worker host: <FILL IN: where the worker runs>

## Known limitations and roadmap

- No automated tests are present yet.
- Submission results do not provide a per-test-case breakdown.
- Only the last test case's stdout, stderr, and compiler output are stored.
- There is no submission rate limit yet.
- The problems list is not paginated.
- Only admins can add problems.
- Judge0 language support is limited to JavaScript (Node.js 12.14.0), Python (3.8.1), and Java (OpenJDK 13.0.1), using the configured older runtimes.

## Screenshots

<!-- TODO: add screenshots to docs/screenshots and link them here -->
