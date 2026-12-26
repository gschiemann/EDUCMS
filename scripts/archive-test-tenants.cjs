#!/usr/bin/env node
/*
 * Archive the customers or locations NAMED ON THE COMMAND LINE, and no others.
 *
 * Archive is a soft delete (it sets archived_at): nothing is destroyed, and
 * `--restore` brings one back. But an archived location gets NO ALERTS, so:
 *
 *   • It acts only on the ids or account addresses (slugs) you type. Until
 *     2026-12-25 it archived everything that was not on a list written in July.
 *   • It refuses one that has a paired screen or an alert on, in itself or in
 *     any location below it. If one of several is refused, none is archived.
 *     The same is checked again, with the rows locked, just before the change.
 *   • It refuses a database that is not on this computer unless
 *     --allow-remote-database is given too. That also covers the dry run.
 *   • Without --apply it is a DRY RUN: it prints what it would do.
 *
 * For a real customer prefer POST /api/v1/tenants/:id/archive: it applies the
 * same rules and also signs that customer's people out. This script does not.
 *
 * Usage:
 *   node scripts/archive-test-tenants.cjs <id or slug> [more…]            # dry run
 *   node scripts/archive-test-tenants.cjs <id or slug> [more…] --apply
 *   node scripts/archive-test-tenants.cjs --restore <id or slug> [--apply]
 *   … --allow-remote-database   only when you mean a database elsewhere
 *
 * Reads DATABASE_URL from the environment, else apps/api/.env, else ./.env.
 * Test: scripts/__tests__/archive-test-tenants.test.cjs (a stand-in client).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { LOCAL_HOST, envFileValues, hostOf } = require('./guard-destructive-db.cjs');

const ROOT = path.join(__dirname, '..');
const ENV_FILES = ['apps/api/.env', '.env'];
const REMOTE_FLAG = '--allow-remote-database';
const FLAGS = new Set(['--apply', '--restore', REMOTE_FLAG]);
/** Holds the platform's own security events. Never a customer. */
const SYSTEM_TENANT = '00000000-0000-0000-0000-000000000000';
/** apps/api/src/emergency/emergency-status.ts CALM_EMERGENCY_STATUSES. */
const CALM = new Set(['', 'INACTIVE', 'NORMAL', 'NONE', 'CLEARED']);

/** `{ names, apply, restore, remote }`, or `{ problem }` when the line cannot be trusted. */
function parseArgs(args) {
  const unknown = args.filter((a) => a.startsWith('-') && !FLAGS.has(a));
  if (unknown.length) return { problem: `Unknown option: ${unknown.join(', ')}` };
  const names = [...new Set(args.filter((a) => !a.startsWith('-')).map((a) => a.trim()).filter(Boolean))];
  if (!names.length) return { problem: 'Name at least one customer: its id or its account address (slug).' };
  return {
    names,
    apply: args.includes('--apply'),
    restore: args.includes('--restore'),
    remote: args.includes(REMOTE_FLAG),
  };
}

function databaseUrl(env, root) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  for (const name of ENV_FILES) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    const value = envFileValues(fs.readFileSync(file, 'utf8'), 'DATABASE_URL').find(Boolean);
    if (value) return value;
  }
  return null;
}

/** The named row, whatever its state. */
async function find(client, name) {
  const { rows } = await client.query(
    'SELECT id, name, slug, parent_id, archived_at FROM tenants WHERE id = $1 OR slug = $1',
    [name],
  );
  return rows;
}

/** Why this customer must not be archived; empty = it may be. Covers every location below it. */
async function reasonsToKeep(client, id) {
  const { rows } = await client.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM tenants WHERE id = $1
       UNION
       SELECT t.id FROM tenants t JOIN tree ON t.parent_id = tree.id
     )
     SELECT t.name, t.emergency_status,
       (SELECT count(*)::int FROM screens s WHERE s.tenant_id = t.id AND s.paired_at IS NOT NULL) AS paired,
       (SELECT count(*)::int FROM emergency_messages m WHERE m.tenant_id = t.id AND m.cleared_at IS NULL
          AND (m.expires_at IS NULL OR m.expires_at > now())) AS messages
     FROM tenants t JOIN tree ON tree.id = t.id`,
    [id],
  );
  if (!rows.length) return ['it could not be read'];
  const reasons = [];
  for (const row of rows) {
    const paired = Number(row.paired);
    // A count that is not a number is not a zero.
    if (paired !== 0) reasons.push(`${row.name} has ${paired} paired screen${paired === 1 ? '' : 's'}`);
    const calm = CALM.has(String(row.emergency_status ?? '').trim().toUpperCase());
    if (!calm || Number(row.messages) !== 0) reasons.push(`${row.name} has an alert or a message on`);
  }
  return reasons;
}

/** Audit row and change together, or neither. */
async function change(client, tenant, restore) {
  await client.query('BEGIN');
  try {
    if (!restore) {
      await client.query('SELECT id FROM tenants WHERE id = $1 FOR UPDATE', [tenant.id]);
      const reasons = await reasonsToKeep(client, tenant.id);
      if (reasons.length) throw new Error(reasons.join('; '));
    }
    await client.query(
      `INSERT INTO audit_logs (id, tenant_id, user_id, action, target_type, target_id, details, created_at)
       VALUES (gen_random_uuid()::text, $1, NULL, $2, 'Tenant', $3, $4, now())`,
      [
        tenant.parent_id || tenant.id,
        restore ? 'TENANT_UNARCHIVED' : 'TENANT_ARCHIVED',
        tenant.id,
        JSON.stringify({ name: tenant.name, slug: tenant.slug, via: 'archive-test-tenants.cjs' }),
      ],
    );
    await client.query(
      restore ? 'UPDATE tenants SET archived_at = NULL WHERE id = $1' : 'UPDATE tenants SET archived_at = now() WHERE id = $1',
      [tenant.id],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

/** Exit code: 0 = done (or a clean dry run), 1 = refused or failed, 2 = nothing to work with. */
async function main({
  args = process.argv.slice(2),
  env = process.env,
  root = ROOT,
  createClient = (connectionString) => new (require('pg').Client)({ connectionString }),
  out = (s) => console.log(s),
  err = (s) => console.error(s),
} = {}) {
  const opts = parseArgs(args);
  if (opts.problem) {
    err(`REFUSING: ${opts.problem}\nUsage: node scripts/archive-test-tenants.cjs <id or slug> [more…] [--restore] [--apply]`);
    return 2;
  }
  const url = databaseUrl(env, root);
  if (!url) {
    err('REFUSING: DATABASE_URL is not set.');
    return 2;
  }
  const client = createClient(url);
  // Both the address as written and the host the driver will really dial (`?host=` moves it).
  const elsewhere = [hostOf(url), client.host].filter((host) => !LOCAL_HOST.test(String(host)));
  if (elsewhere.length && !opts.remote) {
    err(`REFUSING: this database is not on this computer (${elsewhere[0]}). Add ${REMOTE_FLAG} if you mean it.`);
    return 1;
  }

  await client.connect();
  try {
    const targets = [];
    const refused = [];
    for (const name of opts.names) {
      const rows = await find(client, name);
      const tenant = rows[0];
      if (rows.length !== 1) refused.push(`${name}: ${rows.length ? 'names more than one customer; use the id' : 'no such customer'}`);
      else if (tenant.id === SYSTEM_TENANT) refused.push(`${name}: this is the platform's own record`);
      else if (!!tenant.archived_at !== opts.restore) refused.push(`${tenant.name}: ${opts.restore ? 'is not archived' : 'is archived already'}`);
      else {
        const reasons = opts.restore ? [] : await reasonsToKeep(client, tenant.id);
        if (reasons.length) refused.push(`${tenant.name}: ${reasons.join('; ')}`);
        else if (!targets.some((t) => t.id === tenant.id)) targets.push(tenant);
      }
    }
    const verb = opts.restore ? 'restore' : 'archive';
    out(`Would ${verb} (${targets.length}):`);
    for (const t of targets) out(`  - ${t.name}  ${t.id}`);
    if (refused.length) {
      err(`REFUSING, nothing was changed:\n${refused.map((r) => `  ! ${r}`).join('\n')}`);
      return 1;
    }
    if (!opts.apply) {
      out(`DRY RUN: nothing was written. Add --apply to ${verb}.`);
      return 0;
    }
    let failed = 0;
    for (const t of targets) {
      try {
        await change(client, t, opts.restore);
        out(`Done: ${verb} ${t.name} (${t.id})`);
      } catch (e) {
        failed++;
        err(`  ! not changed: ${t.name} (${t.id}): ${e.message}`);
      }
    }
    return failed ? 1 : 0;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(e && e.message ? e.message : e); process.exitCode = 1; },
  );
}

module.exports = { main, parseArgs, SYSTEM_TENANT, REMOTE_FLAG };
