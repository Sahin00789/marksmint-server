# Deploy the server to a VPS with GitHub Actions

The server is a long-running Fastify process (WebSockets + Postgres pooling), so it is **not** deployed to Vercel. The client stays on Vercel; the API deploys from the `Sahin00789/marksmint-server` repository to a Linux VPS over SSH.

Two workflows live in this repo:

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `.github/workflows/ci.yml` | PRs to `main`, pushes to other branches, manual | Drizzle check, typecheck, tests, build |
| `.github/workflows/deploy.yml` | Pushes to `main`, manual | Same checks, then atomic release deploy, migrations, PM2 reload, health check |

Deployments are serialized per environment; a second deploy waits for the first one to finish.

---

## 1. One-time VPS setup

SSH into the VPS as a **non-root** deploy user and prepare the app directory:

```bash
sudo mkdir -p /srv/marksmint/server/{releases,shared}
sudo chown -R "$USER":"$USER" /srv/marksmint
chmod 700 /srv/marksmint/server/shared
```

Create the production environment file. It is never committed and is symlinked into every release:

```bash
nano /srv/marksmint/server/shared/.env
chmod 600 /srv/marksmint/server/shared/.env
```

Use the variables from `.env.example`. Production values that matter most:

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | Runtime DB role (least-privilege app user). |
| `JWT_SECRET`, `COOKIE_SECRET`, `IP_HASH_PEPPER` | Long random values; rotate only with a planned session reset. |
| `APP_ORIGIN` | The Vercel production URL or custom client domain. |
| `COOKIE_SAME_SITE` | `strict` for sibling domains (`app.example.com` + `api.example.com`); `none` only for unrelated sites, and only over HTTPS. Requires the Vercel domain in the Google OAuth allowed origins if Google sign-in is used. |
| `PORT` | Internal port, e.g. `5000`. |
| `TRUST_PROXY` | `true` when the API is behind Nginx/Caddy. |
| `MAIL_DRIVER`, `SMTP_*` | Production email delivery. |
| `CLOUDINARY_*` | Server-only photo upload credentials. |
| `REDIS_URL` | Optional. Enables the 60-second cache for the public results directory and school options, e.g. `redis://127.0.0.1:6379`. Leave unset to serve everything from Postgres. |

Install prerequisites on the VPS:

- Linux with GNU coreutils (`readlink -f`, `mv -T`, `find -mtime`)
- Node.js >= 22 and npm
- PM2 (`npm install -g pm2`)
- `curl`
- Optional: Redis (`apt install redis-server`) if `REDIS_URL` is set
- HTTPS reverse proxy terminating TLS (Nginx/Caddy) and forwarding to `127.0.0.1:$PORT`

Enable PM2 across reboots:

```bash
pm2 startup systemd   # run the command it prints with sudo
pm2 save
```

The workflow starts the process on first deploy if PM2 has no process named `marksmint-server`.

---

## 2. GitHub secrets

Add these under **Repository → Settings → Secrets and variables → Actions** in `marksmint-server`:

| Secret | Required | Example / notes |
| --- | --- | --- |
| `SERVER_HOST` | Yes | VPS IP or DNS name. |
| `SERVER_USER` | Yes | Non-root deploy user. |
| `SERVER_SSH_KEY` | Yes | Private key in OpenSSH format. Generate with `ssh-keygen -t ed25519 -C marksmint-deploy`; add the public key to `~/.ssh/authorized_keys`. |
| `SERVER_SSH_PORT` | No | Defaults to `22`. |
| `SERVER_SSH_FINGERPRINT` | No | Host key fingerprint from `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Recommended. |
| `SERVER_APP_DIR` | Yes | `/srv/marksmint/server`. |
| `HEALTHCHECK_URL` | Yes | Full public readiness URL, e.g. `https://api.example.com/api/v1/health/ready`. |
| `MIGRATION_DATABASE_URL` | No | Owner-role connection string for migrations. If omitted, migrations use `DATABASE_URL` from the shared `.env`. |

Create an `production` environment under **Settings → Environments** if you want required reviewers or branch restrictions before production deploys.

---

## 3. Deploy flow

On every push to `main`:

1. CI checks Drizzle migrations, types, tests and build on GitHub-hosted runners.
2. A source archive of the committed tree is built with `git archive` (no `.env`, `node_modules` or local-only files).
3. The archive is copied to `/tmp` on the VPS and verified with SHA-256.
4. The server extracts it to `releases/<commit-sha>`, symlinks the shared `.env`, runs `npm ci`, builds, and applies migrations.
5. The `current` symlink is switched atomically, then PM2 reloads (or starts) `marksmint-server`.
6. The workflow polls `HEALTHCHECK_URL` for up to 60 seconds.
7. If the health check fails, the previous release is reactivated automatically. Releases older than 14 days are removed.

Manual deploy: **Actions → Server CD → Run workflow**.

The client has no workflow here; Vercel continues to build and deploy it from `marksmint-app`.

---

## 4. Useful commands on the VPS

```bash
cd /srv/marksmint/server/current
pm2 logs marksmint-server --lines 100
pm2 describe marksmint-server
pm2 reload ecosystem.config.cjs --update-env
curl -fsS https://api.example.com/api/v1/health/ready
```

Manual rollback to the previous release:

```bash
ls -1dt /srv/marksmint/server/releases/*/ | head -n 2
cd /srv/marksmint/server
ln -sfn /srv/marksmint/server/releases/<previous-sha> current.tmp
mv -Tf current.tmp current
cd current
pm2 reload ecosystem.config.cjs --update-env
```

---

## 5. Known gaps to address separately

- `tests/` is currently gitignored, so GitHub runners do not have the test suite. CI uses `npm test -- --passWithNoTests`; remove that flag once tests are committed.
- There is no `lint` script in `package.json` yet, so CI does not run one.
- `npm audit --omit=dev --audit-level=high` currently fails on the committed lockfile. Add it as a blocking CI step after upgrading the affected packages.
- The two-role Postgres model in `.ai/07_SECURITY.md` is not fully wired into the app config. Use `MIGRATION_DATABASE_URL` for migrations until that is done.
