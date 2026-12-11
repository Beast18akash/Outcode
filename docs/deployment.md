# Outcode Deployment

This document describes how Outcode is deployed across Vercel, Neon PostgreSQL, and the Azure Ubuntu VM hosting Judge0 CE and the Outcode worker.

## Overview of the three pieces

- **Vercel app:** The Next.js web application ([code-arena-five-kohl.vercel.app](https://code-arena-five-kohl.vercel.app)) runs on Vercel and uses a Clerk development instance for authentication. `POST /api/submissions` creates a `Submission` and a `SubmissionJob` in one database transaction, returns `202`, and sends a wake `POST` after the response (`after(...)`). While the browser polls `GET /api/submissions` every 2 seconds, the API re-rings the wake endpoint if a job stays `PENDING` or `RETRY_WAIT` for at least 10 seconds (throttled in memory to at most once every 15 seconds per submission ID per server instance).
- **Neon database:** PostgreSQL is hosted on Neon's Free plan, which suspends compute after about 5 minutes of inactivity. It stores `User`, `Problem`, `Submission`, and `SubmissionJob` records (`prisma/schema.prisma`) and remains the source of truth for the job queue.
- **Azure VM (Judge0 and worker):** A single Azure Ubuntu VM running Docker and Docker Compose hosts both:
  - **Judge0 CE 1.13.1**, with its own port bound to the VM's loopback address so it is not directly reachable from the internet.
  - **Nginx** as the HTTPS reverse proxy with Let's Encrypt and Certbot on a DuckDNS hostname (for example, `https://judge0.example.duckdns.org`), applying Basic Authentication and rate limiting to Judge0 and forwarding the wake route to the worker's internal port (`127.0.0.1:8787`).
  - **Outcode worker** as a Docker container (`docker-compose.worker.yml` and `Dockerfile.worker`), reading its runtime settings from `.env.worker` (which lives only on the VM and is never committed).

## Environment variables

Only variable names are listed here. Do not place real secrets, tokens, passwords, IP addresses, or hostnames in committed files.

### Web app (`.env.example` — set in Vercel settings)

| Variable | Where it is set | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Vercel settings | PostgreSQL connection string for the web app |
| `SHADOW_DATABASE_URL` | Local / Prisma CLI | Shadow PostgreSQL database; `prisma.config.ts` reads it (`env("SHADOW_DATABASE_URL")`), so it must be set for any Prisma CLI command |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Vercel settings | Clerk publishable key for the web app |
| `CLERK_SECRET_KEY` | Vercel settings | Clerk secret key for the web app |
| `JUDGE0_URL` | Vercel settings | HTTPS Judge0 API base URL (e.g., `https://judge0.example.duckdns.org`); no credentials and never port `2359` |
| `JUDGE0_USERNAME` | Vercel settings | Judge0 API Basic Auth username |
| `JUDGE0_PASSWORD` | Vercel settings | Judge0 API Basic Auth password |
| `WORKER_WAKE_URL` | Vercel settings | Public HTTPS URL of the worker wake route (e.g., `https://judge0.example.duckdns.org/internal/outcode-wake`); leave empty to disable wake ringing |
| `WORKER_WAKE_TOKEN` | Vercel settings | Bearer token matching `WORKER_WAKE_TOKEN` in `.env.worker` |

### Worker (`.env.worker.example` — set in `.env.worker` on the VM)

| Variable | Where it is set | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | VM `.env.worker` | Direct Neon PostgreSQL connection string for the worker (do not use the pooler) |
| `JUDGE0_URL` | VM `.env.worker` | HTTPS Judge0 API base URL; no credentials and never port `2359` |
| `JUDGE0_USERNAME` | VM `.env.worker` | Judge0 API Basic Auth username |
| `JUDGE0_PASSWORD` | VM `.env.worker` | Judge0 API Basic Auth password |
| `WORKER_WAKE_TOKEN` | VM `.env.worker` | Shared Bearer token (at least 32 characters, e.g., from `openssl rand -hex 32`); must match Vercel's `WORKER_WAKE_TOKEN` |
| `WORKER_WAKE_PORT` | VM `.env.worker` | HTTP port for authenticated worker wake signals (default `8787`) |
| `WORKER_IDLE_POLL_MS` | VM `.env.worker` | Maximum idle sleep in milliseconds before checking the queue again (default `21600000`, i.e. 6 hours) |

## Runbook for the worker

Run these commands from the repository root on the Azure VM with `.env.worker` present:

- **Build:**

```bash
docker compose -f docker-compose.worker.yml build
```

- **Start:**

```bash
docker compose -f docker-compose.worker.yml up -d
```

- **View logs:**

```bash
docker compose -f docker-compose.worker.yml logs -f
```

- **Stop:**

```bash
docker compose -f docker-compose.worker.yml down
```

Note: `docker compose -f docker-compose.worker.yml stop` keeps the container, whereas `docker compose -f docker-compose.worker.yml down` removes it.

- **Update after a `git pull`:**

```bash
docker compose -f docker-compose.worker.yml build
docker compose -f docker-compose.worker.yml up -d
```

> Do not run `docker compose config` (or `docker compose -f docker-compose.worker.yml config`) with real `.env` or `.env.worker` files present, because it can print resolved secrets to the terminal.

### Rotating `WORKER_WAKE_TOKEN`

1. Generate a new token of at least 32 characters (for example, `<YOUR_TOKEN>` from `openssl rand -hex 32`).
2. Update `WORKER_WAKE_TOKEN` in both `.env.worker` on the VM and the Vercel environment settings.
3. Restart the worker on the VM (`docker compose -f docker-compose.worker.yml down` followed by `docker compose -f docker-compose.worker.yml up -d`) and redeploy the web app on Vercel.

## The Nginx wake route

First, define the rate-limit zone in a file under `conf.d`:

```nginx
limit_req_zone $binary_remote_addr zone=outcode_wake:1m rate=2r/s;
```

Then include this location inside the HTTPS `server` block (for example, on `https://judge0.example.duckdns.org`), outside the password-protected `location /`:

```nginx
location = /internal/outcode-wake {
    limit_except POST { deny all; }
    limit_req zone=outcode_wake burst=5 nodelay;
    limit_req_status 429;
    client_max_body_size 1k;
    proxy_pass http://127.0.0.1:8787/wake;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_connect_timeout 2s;
    proxy_read_timeout 5s;
}
```

This route skips Basic Auth because the worker verifies its own Bearer token and the `Authorization` header would otherwise be used by Basic Auth. When changing this configuration, run `nginx -t` to validate it and apply it with a reload rather than a restart.

This wake route is publicly reachable, requires the Bearer token, and is rate-limited by Nginx; a leaked `WORKER_WAKE_TOKEN` could only make the worker check its queue.

## Safety rules

- Never commit `.env`, `.env.worker`, or any other `.env.*` file containing real values (only `.env.example` and `.env.worker.example` are committed).
- Never use the production database for tests; `tests/integration/next-due.test.ts` only rejects `TEST_DATABASE_URL` when it equals `DATABASE_URL`, so always check the database host before running integration tests and never point `TEST_DATABASE_URL` at the production database.
- Never run `docker system prune` with volumes on the VM because Judge0's database lives in a Docker volume.
