# MarksMint Server

Fastify + TypeScript API for the Marksmint multi-tenant school academic records platform.

## Requirements

- Node.js >= 22
- PostgreSQL
- npm (or pnpm)

## Setup

```bash
cp .env.example .env   # then fill in real values; never commit .env
npm ci                 # or: pnpm install
npm run db:migrate
npm run dev
```

See `.env.example` for all supported environment variables.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server with hot reload |
| `npm run build` | Compile TypeScript into `dist/` |
| `npm start` | Run the compiled server |
| `npm run typecheck` | Type-check without emitting files |
| `npm run db:generate` | Generate a Drizzle migration |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:studio` | Open Drizzle Studio |
| `npm test` | Run the test suite |

## Project layout

- `src/` — application code (modules, db schema, plugins, shared utilities)
- `drizzle/` — generated SQL migrations and snapshots
- `tests/` — unit and integration tests
- `ecosystem.config.cjs` — PM2 process config
