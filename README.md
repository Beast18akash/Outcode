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
  B[Browser] -->|"POST /api/submissions"| V["Vercel API (Next.js)"]
  V -->|"1 tx: create Submission + SubmissionJob"| N[("Neon PostgreSQL")]
  V -->|"after 202 response: wake POST"| X["Nginx (HTTPS)"]
  X -->|"forward to /wake"| W["Outcode Worker"]
  W -->|"claim job"| N
  W -->|"HTTPS + Basic Auth"| J["Judge0 CE"]
  J -->|"verdict and output"| W
  W -->|"write result"| N
  B -->|"poll GET /api/submissions"| V
  V -->|"read owned submission"| N
```

## How judging works

`POST /api/submissions` creates a `Submission` and a `SubmissionJob` in one database transaction. The worker claims one eligible job with `FOR UPDATE SKIP LOCKED`, increments its attempt count, assigns a UUID lock token, and grants a 180-second lease.

While Judge0 executes the test cases, the worker renews the lease every 60 seconds. Completion, rejection, and retry transitions all require the job to still be `RUNNING`, to have the same lock token, and to have an unexpired lease, so a worker that has lost ownership cannot write a result.

Infrastructure failures retry while attempts remain. The delay is exponential: 5 seconds × 2^(attempt − 1), capped at 300 seconds. The default maximum is three attempts; an exhausted job becomes `DEAD`, and its submission becomes `FAILED` with `JUDGE_ERROR`. While the worker is awake it also runs a recovery pass every 60 seconds, and in wake mode it wakes when a job becomes due (for example a retry or an expired lease). The pass marks jobs whose attempts are already exhausted as `DEAD`, in batches of up to 100.

## Security and design decisions

- The server checks the database role for `ADMIN` before creating, editing, or deleting problems.
- The problem page selects only display-safe fields; hidden test cases and reference solutions are not selected or sent to the browser.
- `GET /api/submissions` queries by both the submission ID and the signed-in user's database ID, so a result is readable only by its owner.
- Before a problem is created or updated, reference solutions run against its test cases through Judge0.
- `JUDGE0_URL` must be HTTPS, cannot contain credentials, and cannot use port 2359.
- Problem payloads are validated with Zod before create and update operations.
- The create-problem page (`app/create-problem/page.tsx`) redirects non-admin users away, and the API handlers return generic `500` responses (`app/api/submissions/route.ts`, `app/api/problems/[problemId]/route.ts`, `app/api/create-problem/route.ts`) without exposing internal error messages.
- `POST /api/submissions` enforces a 50,000-character source code limit (`413`) and best-effort per-account limits of at most 3 `PENDING` submissions and a 3-second minimum interval between submissions (`429`).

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
```

Copy the environment template:

```bash
# macOS / Linux / Git Bash
cp .env.example .env
```

```cmd
:: Windows cmd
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

See [docs/deployment.md](docs/deployment.md) for the full deployment overview, environment variables, Nginx wake route configuration, and worker runbook.

New users default to the `USER` role. To grant admin access, manually update that user's `role` column in the database to `ADMIN`.

## Where it runs

- **Web app:** Hosted on Vercel ([code-arena-five-kohl.vercel.app](https://code-arena-five-kohl.vercel.app)). Authentication currently uses a Clerk development instance.
- **Database:** Neon PostgreSQL on the Free plan, which suspends compute after about 5 minutes of inactivity.
- **Judge0 and worker:** Self-hosted on a single Azure Ubuntu VM using Docker and Docker Compose:
  - **Judge0 CE 1.13.1** runs with its own port bound to the VM's loopback address so it is not reachable directly from the internet.
  - **Nginx** acts as the reverse proxy with HTTPS (Let's Encrypt and Certbot) on a DuckDNS hostname (such as `https://judge0.example.duckdns.org`), applying Basic Authentication and rate limiting to Judge0 and exposing a dedicated wake route forwarded to the worker's internal port (`127.0.0.1:8787`).
  - **Outcode worker** runs as a Docker container (`docker-compose.worker.yml`) on that same VM, with its settings in a `.env.worker` file that exists only on the VM and is never committed.

## Wake mode and why it exists

Neon PostgreSQL on the Free plan suspends compute after about 5 minutes of inactivity. When wake mode is disabled, the worker polls PostgreSQL every 2 seconds, which would keep Neon compute awake all the time. Wake mode lets the worker sleep when the queue is empty and wake up when a submission arrives.

**How the wake flow works:**

1. `POST /api/submissions` writes the `Submission` and `SubmissionJob` in one transaction and returns `202`.
2. After the response is sent (`after(...)`), the Next.js API sends an authenticated `POST` request (`Authorization: Bearer <YOUR_TOKEN>`) to `WORKER_WAKE_URL` (`lib/wake-worker.ts`).
3. Nginx receives that request on its wake location and proxies it to the worker's internal wake endpoint (`/wake` on port `8787` by default).
4. The worker verifies the Bearer token with a constant-time comparison (`crypto.timingSafeEqual` over SHA-256 digests in `worker/src/wake-server.ts`) and rings its in-process wake signal.
5. A wake signal is only a hint: the PostgreSQL database (`SubmissionJob`) remains the source of truth.

**Lost-signal safeguards:**

- **Pending-signal flag:** If a wake signal arrives while the worker is busy processing a job, an in-memory `pendingRing` flag (`worker/src/wake-signal.ts`) ensures the next wait returns immediately without sleeping.
- **Re-ring after 10 seconds:** While the browser keeps polling `GET /api/submissions` (every 2 seconds; `modules/problems/components/problem-solver.tsx` stops polling after 2 minutes), if a job has been claimable for at least 10 seconds (measured from the job's `availableAt` via `shouldRingForJob` in `lib/wake-policy.ts`), the API sends the wake signal again, throttled in memory to at most once every 15 seconds per submission ID per server instance.
- **Safety poll (default 6 hours):** With wake mode enabled, the worker still wakes on a timer after `WORKER_IDLE_POLL_MS` (`21600000` ms / 6 hours by default) even if no signal arrives.
- **Sleep until next due job:** Before sleeping on an empty claim, the worker queries PostgreSQL (`getNextDueInMs` in `worker/src/queue.ts`) for the earliest `PENDING`/`RETRY_WAIT` `availableAt` or `RUNNING` `leaseExpiresAt` and caps its sleep to that due time (plus 500 ms slack, at least 1,000 ms, and at most `WORKER_IDLE_POLL_MS`), so scheduled retries and expired leases are not missed.

## Testing

Automated tests use Vitest (`vitest.config.ts` includes `tests/unit` and `tests/integration`). There is no CI workflow yet.

Run unit tests (integration tests skip automatically when `TEST_DATABASE_URL` is unset):

```bash
npm test
```

You can also target a directory directly:

```bash
npx vitest run tests/unit
```

To run the integration tests (`tests/integration/next-due.test.ts`), set `TEST_DATABASE_URL` to a separate PostgreSQL database and run:

```bash
npx vitest run tests/integration
```

`TEST_DATABASE_URL` must point to a dedicated test database and must never be the production database. Note that `tests/integration/next-due.test.ts` only rejects `TEST_DATABASE_URL` when it equals `DATABASE_URL`, so you must always check the database host before running integration tests and never point `TEST_DATABASE_URL` at the production database.

## Performance (informal)

Manual observations (informal, not benchmarks):

- About 8 seconds from clicking Submit to a verdict when the Neon database was awake.
- About 13 seconds from clicking Submit to a verdict when the Neon database had been asleep.

## Known limitations

- No CI workflow is configured yet.
- Only the last test case's `stdout`, `stderr`, and `compileOutput` are stored and shown, with no per-test-case breakdown.
- Test cases execute sequentially in a loop, polling Judge0 every 1 second per test case (`lib/judge0-core.ts`).
- A single worker container runs on a single Azure VM alongside Judge0 (single point of failure).
- Wake signals and the 10-second re-ring safeguard rely on the Nginx wake route being reachable (while the 6-hour safety poll runs on the same single VM).
- If a wake signal is lost and the user closes the tab (or the browser stops polling after 2 minutes), the job waits until the worker's safety poll runs (default 6 hours).
- The Nginx wake route is publicly reachable, but requires the Bearer token and is rate-limited by Nginx; a leaked `WORKER_WAKE_TOKEN` could only make the worker check its queue.
- Per-account submission limits in `app/api/submissions/route.ts` (at most 3 pending submissions and a 3-second minimum interval) are best-effort (concurrent requests can pass the checks before writing), and the 15-second wake re-ring throttle in `lib/wake-policy.ts` is kept in memory per server instance.
- Authentication currently uses a Clerk development instance.
- Judge0 runs older configured language runtimes: JavaScript (`Node.js 12.14.0`), Python (`Python 3.8.1`), and Java (`OpenJDK 13.0.1`), defined in [lib/judge0-core.ts](lib/judge0-core.ts).
- Problems can only be created, edited, or deleted by `ADMIN` users.

## About the author

- **Name:** Akash Holsambre
- **Education:** B.E. in Artificial Intelligence and Data Science, Vidyavardhini's College of Engineering and Technology (VCET), expected graduation 2028
- **GitHub:** [Beast18akash](https://github.com/Beast18akash)
- **LinkedIn:** [Akash Holsambre](https://www.linkedin.com/in/akash-holsambre-202279319/)
