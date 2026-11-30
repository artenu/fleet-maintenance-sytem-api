@AGENTS.md

# CLAUDE.md — FMS Backend & Database (Standar Artenu v2.3)

Dedicated instructions for Claude Code working on `be-fleet-management-system`.
Combines the generated NestJS 12 ESM project rules (`AGENTS.md`) with **Standarisasi Tech Stack Artenu v2.3**.

## 1. Scope & Single Source of Truth (SSOT)

Stay strictly inside `fleet maintenance system/` (`../`). Never read or depend on repositories outside `fleet maintenance system/`.

Before designing or modifying schemas, DTOs, or endpoints, always sync against:
1. Frontend types & hooks: `../fe-fleet-management-system/src/types/` (especially `TireManagement/tires.ts`, `TireLifecycleView/`, `VehicleInspectionView/`), `../fe-fleet-management-system/src/hooks/`, and `../fe-fleet-management-system/AGENTS.md`
2. ERD & business flow docs: `../erd_fms_database.md` and `../fleet-maintenance-system-flow.md`
3. Check the `[FMS FE-BE Sync Check]` output at session start (or run `/sync-fe-be` from parent `../`) to detect recent FE additions/changes.

## 2. Tech Stack & Project Runtime Reality

- **Core (Artenu v2.3 Wajib)**: **TypeScript (`strict: true`)**, **NestJS** (Modular Monolith), **Prisma ORM** (`@prisma/client` + `@prisma/adapter-pg` + `pg`), **PostgreSQL**.
- **Project Setup Differences Noted**:
  - This repo uses **ESM** (`"type": "module"`, `module: "nodenext"`): all relative imports MUST end in `.js`, and use `import.meta.dirname` instead of `__dirname`.
  - Unit & E2E tests use **Vitest** + **Supertest** (`npm test`, `npm run test:e2e`, `vi.fn()`); linter uses **`oxlint`** (`npm run lint`); formatter uses **Prettier** (`npm run format`).
  - Default Artenu packages to install as modules are added: `class-validator`, `class-transformer`, `@nestjs/swagger`, `@nestjs/config`, `@nestjs/throttler`, `helmet`, `nestjs-pino`, `@types/multer`.
- **TypeScript Rules**: No `any` (use `unknown` + narrowing). Prefer `interface` for extendable shapes and `type` for unions/utilities. Never use `@ts-ignore` (use `@ts-expect-error` with reason only if unavoidable). Avoid constructor parameter properties (`constructor(public x)`) so code remains compatible if `erasableSyntaxOnly` is enabled.

## 3. Architecture & Folder Structure (Modular Monolith)

```text
src/
├── main.ts                  # Global prefix /api/v1, helmet, CORS whitelist, ValidationPipe,
│                            # ExceptionFilter, ResponseInterceptor, Swagger /api/docs
├── app.module.ts
├── config/                  # Env validation via @nestjs/config + class-validator
├── common/
│   ├── guards/              # Global JwtAuthGuard, RolesGuard
│   ├── decorators/          # @Public(), @Roles(), @CurrentUser()
│   ├── filters/             # Global Exception Filter
│   └── interceptors/        # Global Response Interceptor
├── prisma/                  # PrismaModule + single PrismaService (with soft-delete extension)
└── modules/
    └── <feature>/           # NestJS kebab-case suffix files:
        ├── <feature>.module.ts
        ├── <feature>.controller.ts
        ├── <feature>.service.ts
        └── dto/             # One DTO per action (class-validator + @nestjs/swagger)
prisma/
├── schema.prisma
├── migrations/
└── seed.ts                  # Idempotent upsert seed
test/                        # E2E API tests (Vitest + Supertest against ephemeral PostgreSQL)
```

Module boundary rules:
- **Thin controllers**: accept validated DTO/params, delegate to service, return result.
- **Business logic & state transitions in services** (tire rules: steer R1 warning / R2+ block, 3x puncture -> mandatory AFKIR, expiry 1y in-use / 5y warehouse, audit H-3 status, Drop & Hook head vs chassis placement).
- Cross-module access MUST use exported NestJS services, never directly querying another module's Prisma models.
- Multi-table writes MUST run inside `prisma.$transaction`.

## 4. Database & Data Conventions (Artenu v2.3 Sections 5.2, 9, 12)

- **Naming**: Prisma models in `PascalCase`; PostgreSQL tables & columns in `snake_case` via `@map` and `@@map`.
- **Primary Keys**: `UUID` (`@default(uuid())`).
- **Timestamps & Dates**:
  - Event moments: `DateTime @db.Timestamptz(3)` (UTC, ISO 8601 with `Z`).
  - Business dates without time (inspection date, install/warehouse date, expiry date, audit schedule date): `DateTime @db.Date` (`YYYY-MM-DD`). Compute "today" in backend using `APP_TIMEZONE` (`Asia/Jakarta`).
- **Money & Percentages**: `Decimal @db.Decimal(18, 2)` (use `Prisma.Decimal`, serialize as numeric string e.g. `"12500000.00"`). Percentages use `Decimal @db.Decimal(5, 2)`. Never use float for money.
- **Enums & Business Doc Numbers**: Fixed statuses use Prisma `enum` (UI labels belong in FE). Business document numbers (BAP, mutation/audit numbers) are generated server-side inside `prisma.$transaction`.
- **Soft Delete**: Important business tables use `deleted_at` (`DateTime? @map("deleted_at") @db.Timestamptz(3)`) enforced via Prisma Client extension (`deletedAt: null`), plus partial unique indexes in SQL migrations where needed.
- **Migrations**: Only via `prisma migrate dev` (dev) and `prisma migrate deploy` (staging/prod). Destructive column changes must be phased across releases.

## 5. API, Auth & File Upload Conventions (Artenu v2.3 Sections 8, 10, 12.3)

- **REST Prefix & Naming**: `/api/v1/...`, plural `kebab-case` nouns (e.g. `/api/v1/vehicles`, `/api/v1/tires`, `/api/v1/monthly-audits`, `/api/v1/vehicle-inspections`).
- **Non-CRUD State Actions**: `POST /api/v1/<resource>/:id/<kebab-verb>` (e.g. `POST /api/v1/tires/:id/mount`, `POST /api/v1/tires/:id/rotate`, `POST /api/v1/tires/:id/afkir`, `POST /api/v1/monthly-audits/:id/extend`). Never allow arbitrary `PATCH` on `status`.
- **Validation**: Global `ValidationPipe({ whitelist: true, transform: true })` with `class-validator` + `class-transformer` (not Yup/Zod, so DTOs stay single-source for Swagger).
- **Response Format**:
  - Success: `{ success: true, message, data, meta? }` (`page`, `limit` default 20 max 100, `?sort=-createdAt`).
  - Error: `{ success: false, message, errors?: [{ field, message }] }`.
  - Status codes: `200/201`, `400` malformed request, `401`, `403`, `404`, `409` domain conflict, `422` validation failure (`errors` required), `429`, `500`.
- **Auth & RBAC**: Global `JwtAuthGuard` + `@Public()` + `RolesGuard` (`@Roles(...)`). Short-lived JWT access token (15m) + hashed rotated refresh token (7d) in `httpOnly, Secure, SameSite=Strict` cookie at `/api/v1/auth`. Hash passwords with `argon2id` or `bcrypt` (cost >= 12). Audit-log sensitive actions.
- **File Uploads**: `FileInterceptor` (multer) enforcing `MAX_UPLOAD_MB` (default 25 MB), MIME + extension whitelist (`jpg`, `png`, `pdf`), UUID storage filename in `UPLOAD_DIR` or S3/MinIO, original filename in DB, served via authorized endpoint or short-lived signed URL.
- **Healthcheck**: Expose `GET /api/v1/health` (verifies PostgreSQL connectivity).

## 6. Keeping Frontend in Sync

When adding or changing endpoints/DTOs:
1. Keep `@nestjs/swagger` decorators complete and accurate at `/api/docs`.
2. Export `openapi.json` (or update `../api_contract_fms.md`) so `fe-fleet-management-system` can generate types via `openapi-typescript`.
3. Update `../erd_fms_database.md` whenever Prisma models, enums, or relations change.
4. Use Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`).
