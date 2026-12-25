import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { SYSTEM_TEMPLATE_PRESETS } from '../../../apps/api/src/templates/system-presets';
// Phase 2 sports stats: the global milestone catalog. Imported raw via the
// same relative-source pattern the system-presets import uses (tsx resolves
// the TS directly — no dependency on @cms/api-types' built dist/).
import { MILESTONE_DEFS } from '../../api-types/src/sports';

const prisma = new PrismaClient();

// SEC-004 (2026-09-04): the seed password was published in this public repo
// and was a LIVE production login until it was rotated. A local seed may keep
// a well-known default; production must not. `SEED_PASSWORD` overrides it.
const SEED_PASSWORD =
  process.env.SEED_PASSWORD ||
  (process.env.NODE_ENV === 'production'
    ? (() => {
        throw new Error('SEED_PASSWORD must be set when seeding a production database');
      })()
    : 'admin123');

async function main() {
  // ─────────────────────────────────────────────────────
  // SAFETY GATE — preserve tenant work on every seed run.
  // ─────────────────────────────────────────────────────
  // The original script unconditionally deleted EVERY template (system
  // AND tenant-built), every playlist, every asset, every user, every
  // tenant — wiping months of operator work on every `pnpm db:seed`.
  // That repeated nuke is what kept eating your custom templates.
  //
  // New default: REFRESH-ONLY. Re-upserts the system template presets
  // and creates the demo tenant/users only if they don't already
  // exist. Custom (`isSystem = false`) templates, playlists, schedules,
  // assets, screens, audit log entries, and notifications are left
  // strictly alone.
  //
  // To get the old destructive behavior (e.g. when explicitly setting
  // up a fresh dev DB) set `SEED_FULL_RESET=true` on the command line.
  const fullReset = process.env.SEED_FULL_RESET === 'true';

  if (fullReset) {
    console.warn('⚠️  SEED_FULL_RESET=true — wiping ALL tenant data including custom templates.');
    await prisma.templateZone.deleteMany();
    await prisma.template.deleteMany();
    // AuditLog is immutable append-only. NEVER wipe in prod, and honor an
    // explicit PRESERVE_AUDIT opt-out even in dev (e.g. debugging against a
    // shared/prod-like DB where someone set NODE_ENV=development). Defense
    // in depth: two independent env checks before any destructive delete.
    if (process.env.NODE_ENV !== 'production' && !process.env.PRESERVE_AUDIT) {
      await prisma.auditLog.deleteMany();
    } else {
      console.log('[seed] skipping auditLog.deleteMany (NODE_ENV=prod or PRESERVE_AUDIT=1)');
    }
    await prisma.schedule.deleteMany();
    await prisma.playlistItem.deleteMany();
    await prisma.playlist.deleteMany();
    await prisma.asset.deleteMany();
    await prisma.assetFolder.deleteMany();
    await prisma.screen.deleteMany();
    await prisma.screenGroup.deleteMany();
    await prisma.user.deleteMany();
    await prisma.tenant.deleteMany();
  } else {
    // Refresh-only: drop ONLY system template zones + system templates.
    // Custom (tenant-built) templates and EVERYTHING ELSE are preserved.
    const systemTemplates = await prisma.template.findMany({
      where: { isSystem: true },
      select: { id: true },
    });
    const systemTemplateIds = systemTemplates.map((t) => t.id);
    if (systemTemplateIds.length > 0) {
      await prisma.templateZone.deleteMany({ where: { templateId: { in: systemTemplateIds } } });
      await prisma.template.deleteMany({ where: { id: { in: systemTemplateIds } } });
    }
    console.log(`Refresh-only mode: preserved all custom templates + tenant data. Dropping ${systemTemplateIds.length} stale system presets to re-upsert.`);
  }

  console.log('Seeding demo tenant (idempotent)...');

  // Hash the seed password once (Argon2id is expensive).
  const passwordHash = await argon2.hash(SEED_PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  // Idempotent upsert. If the tenant / users / starter playlists already
  // exist the seed leaves them unchanged. Without this the script
  // crashed on re-run because of unique-constraint violations.
  const district = await prisma.tenant.upsert({
    where: { id: '00000000-0000-0000-0000-000000000001' },
    update: {},
    create: {
      id: '00000000-0000-0000-0000-000000000001',
      name: 'Springfield School District',
      slug: 'springfield-district',
      // Local and CI fixture only (the seed refuses a non-local database).
      // An organization that never states a choice now requires a second
      // factor for its admins; the seeded accounts have none, and the
      // accessibility audit and local sign-in use them with a password.
      // So the fixture states its choice explicitly instead of riding the
      // default.
      mfaEnforced: false,
    },
  });
  const school = await prisma.tenant.upsert({
    where: { id: '00000000-0000-0000-0000-000000000002' },
    update: {},
    create: {
      id: '00000000-0000-0000-0000-000000000002',
      name: 'Springfield Elementary',
      slug: 'springfield-elementary',
      parentId: district.id,
      mfaEnforced: false,
    },
  });

  // CRED-01 (2026-08-04) — NEVER MINT A SUPER_ADMIN IN PRODUCTION FROM SEED.
  //
  // SEED_PASSWORD is a public constant in a public repo, and this account is
  // the one the prod-smoke workflow logs into. It was created SUPER_ADMIN, and
  // had to be demoted by hand in production on 2026-05-28
  // (apps/api/scripts/demote-seed-admin.ts). Because the literal here was never
  // changed, any fresh seed run against a production database would silently
  // recreate a platform-wide super-admin whose password anyone can read on
  // GitHub — undoing that remediation without a trace.
  //
  // Dev and test behaviour is deliberately UNCHANGED (they still get the
  // SUPER_ADMIN they have always had, because local fixtures and several specs
  // assume it). Only a production seed is degraded, to the same CONTRIBUTOR the
  // live row already carries — so this matches production reality rather than
  // fighting it.
  const seedAdminRole = process.env.NODE_ENV === 'production' ? 'CONTRIBUTOR' : 'SUPER_ADMIN';
  if (seedAdminRole !== 'SUPER_ADMIN') {
    console.warn(
      '  ⚠ NODE_ENV=production — seeding admin@springfield.edu as CONTRIBUTOR, not SUPER_ADMIN.\n' +
      '    The seed password is public; a production super-admin must be created by hand.',
    );
  }
  const admin = await prisma.user.upsert({
    where: { email: 'admin@springfield.edu' },
    update: {}, // never reset a real admin's password from seed
    create: {
      tenantId: school.id,
      email: 'admin@springfield.edu',
      passwordHash,
      role: seedAdminRole,
    },
  });
  await prisma.user.upsert({
    where: { email: 'teacher@springfield.edu' },
    update: {},
    create: {
      tenantId: school.id,
      email: 'teacher@springfield.edu',
      passwordHash,
      role: 'CONTRIBUTOR',
    },
  });

  // SEC-014 (2026-09-04) — NEVER PRINT THE PASSWORD.
  //
  // These two lines used to interpolate `SEED_PASSWORD` directly. On a local
  // box that only echoed the public `admin123` default; on a production or CI
  // run it wrote the OPERATOR'S OWN chosen secret into stdout, which is
  // captured by CI logs, Railway deploy logs, terminal scrollback and shell
  // history — durable, searchable, and readable by anyone with log access. A
  // secret that reaches a log is exposed, and the seed is exactly the moment a
  // fresh one is chosen.
  //
  // The line still says WHERE the password came from, because that is the part
  // an operator actually needs ("did my env var take effect, or am I on the
  // default?"). Print the source, never the value.
  const seedPasswordSource = process.env.SEED_PASSWORD
    ? 'the SEED_PASSWORD environment variable'
    : 'the public dev default (see packages/database/prisma/seed.ts)';
  console.log(`  Admin:   admin@springfield.edu   (password: ${seedPasswordSource})`);
  console.log(`  Teacher: teacher@springfield.edu (password: ${seedPasswordSource})`);
  console.log('  Existing users keep the password they already have — seed never resets one.');

  // Starter playlists: only create if NONE exist for this tenant. Once
  // an operator has built any real playlists, leave them alone.
  const existingPlaylistCount = await prisma.playlist.count({ where: { tenantId: school.id } });
  if (existingPlaylistCount === 0) {
    await prisma.playlist.createMany({
      data: [
        { tenantId: school.id, name: 'Morning Announcements' },
        { tenantId: school.id, name: 'Lunch Menu Display' },
      ],
    });
    console.log('  Seeded 2 empty starter playlists.');
  } else {
    console.log(`  Skipped starter playlists (tenant already has ${existingPlaylistCount}).`);
  }

  // No seed assets — users upload their own content via the UI.
  // Playlists are created empty and populated through the playlist editor.

  // Seed audit logs
  const actions = [
    { action: "USER_LOGIN", targetType: "User", details: { email: "admin@springfield.edu" } },
    { action: "SCREEN_PROVISIONED", targetType: "Screen", details: { name: "Display 1" } },
    { action: "SYSTEM_INITIALIZED", targetType: "System", details: { note: "Seed data loaded" } },
  ];

  for (const log of actions) {
    await prisma.auditLog.create({
      data: {
        tenantId: school.id,
        userId: admin.id,
        action: log.action,
        targetType: log.targetType,
        details: JSON.stringify(log.details),
      }
    });
  }

  // ─────────────────────────────────────────────────────
  // Seed system template presets
  // ─────────────────────────────────────────────────────
  console.log('Seeding system template presets...');

  // Re-create each system preset by id. The earlier deleteMany already
  // cleared the old system rows; this loop just recreates them.
  // Custom (tenant-built) templates are NOT touched.
  for (const preset of SYSTEM_TEMPLATE_PRESETS) {
    await prisma.template.create({
      data: {
        id: preset.id,
        name: preset.name,
        description: preset.description,
        category: preset.category,
        orientation: preset.orientation,
        schoolLevel: preset.schoolLevel ?? 'UNIVERSAL',
        screenWidth: preset.screenWidth,
        screenHeight: preset.screenHeight,
        bgColor: preset.bgColor,
        bgGradient: preset.bgGradient,
        bgImage: preset.bgImage,
        isSystem: true,
        status: 'ACTIVE',
        tenantId: null,
        zones: {
          create: preset.zones.map((z, i) => ({
            name: z.name,
            widgetType: z.widgetType,
            x: z.x,
            y: z.y,
            width: z.width,
            height: z.height,
            zIndex: z.zIndex ?? 0,
            sortOrder: z.sortOrder ?? i,
            defaultConfig: z.defaultConfig ? JSON.stringify(z.defaultConfig) : null,
          })),
        },
      },
    });
  }

  console.log(`  Templates: ${SYSTEM_TEMPLATE_PRESETS.length} system presets seeded`);

  // ─────────────────────────────────────────────────────
  // Seed global stat-milestone definitions (Phase 2 sports)
  // ─────────────────────────────────────────────────────
  // Upsert the GLOBAL (tenantId = null) milestone catalog from
  // @cms/api-types MILESTONE_DEFS. Tenant rows can shadow these later;
  // here we only own the platform defaults.
  //
  // Idempotent: StatMilestoneDef has no compound unique index, so we
  // can't use prisma.upsert directly. Instead we match on the stable
  // logical key — (tenantId=null, sport, statKey, kind, threshold) —
  // and update-if-present / create-if-absent. Re-running the seed
  // therefore never duplicates rows; it just refreshes label/cue/emoji
  // for any def whose copy changed upstream.
  console.log('Seeding global stat-milestone definitions...');
  let milestonesCreated = 0;
  let milestonesUpdated = 0;
  for (const def of MILESTONE_DEFS) {
    // `threshold` is optional (RECORD rows have none). Prisma treats
    // `undefined` as "no filter", so coalesce to `null` to match the
    // nullable column precisely and keep the key stable.
    const threshold = def.threshold ?? null;
    const existing = await prisma.statMilestoneDef.findFirst({
      where: {
        tenantId: null,
        sport: def.sport,
        statKey: def.statKey,
        kind: def.kind,
        threshold,
      },
      select: { id: true },
    });
    if (existing) {
      await prisma.statMilestoneDef.update({
        where: { id: existing.id },
        data: {
          label: def.label,
          cueKey: def.cueKey,
          emoji: def.emoji ?? null,
          active: true,
        },
      });
      milestonesUpdated += 1;
    } else {
      await prisma.statMilestoneDef.create({
        data: {
          tenantId: null,
          sport: def.sport,
          statKey: def.statKey,
          kind: def.kind,
          threshold,
          label: def.label,
          cueKey: def.cueKey,
          emoji: def.emoji ?? null,
          active: true,
        },
      });
      milestonesCreated += 1;
    }
  }
  console.log(
    `  Milestones: ${MILESTONE_DEFS.length} global defs ensured ` +
      `(${milestonesCreated} created, ${milestonesUpdated} refreshed)`,
  );

  console.log('Seed completed successfully!');
  console.log(`  District: ${district.name}`);
  console.log(`  School: ${school.name}`);
  console.log(`  Screens: 0 (provision via player app)`);
  console.log(`  Playlists: 2 (empty — add content via the CMS)`);
  console.log(`  Assets: 0 (upload via Assets page)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
