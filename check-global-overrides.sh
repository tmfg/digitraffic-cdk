#!/usr/bin/env bash

# Check if globalOverrides in pnpm-config.json are still needed.
#
# An override can be removed only when every package that depends on the overridden package
# requests a range that excludes the versions the override covers. A safe version in today's
# lockfile is not enough: a range like ^14.0.3 can still pick a vulnerable 14.0.4 later.
#
# Ranges in peerDependencies are reported as blocking too. A peer can be ignored only when every
# Rush project that uses the package with that peer depends on the overridden package directly
# with a safe version; check that by hand (see DEPENDENCY_OVERRIDES.md).
#
# For each override this prints the depending packages whose requested range still allows a
# version the override covers. Requires `rush install` (reads common/temp) and network access
# to the npm registry.

set -euo pipefail

CONFIG_FILE="common/config/rush/pnpm-config.json"
LOCKFILE="common/temp/pnpm-lock.yaml"
HOISTED="common/temp/node_modules/.pnpm/node_modules"

if [ ! -f "$LOCKFILE" ]; then
  echo "⚠️  $LOCKFILE not found. Run 'rush install' first."
  exit 1
fi

node - "$CONFIG_FILE" "$LOCKFILE" "$HOISTED" <<'EOF_NODE'
const { readFileSync } = require("node:fs");
const path = require("node:path");
const [configFile, lockfile, hoisted] = process.argv.slice(2);

function load(name) {
  try {
    return require(path.resolve(hoisted, name));
  } catch {
    console.error(`⚠️  ${name} not found in ${hoisted}. Run 'rush install' first.`);
    process.exit(1);
  }
}
const semver = load("semver");
const yaml = load("js-yaml");

// pnpm-config.json is JSON with comments, so read the override lines with a pattern.
const overrides = Object.fromEntries(
  [...readFileSync(configFile, "utf8").matchAll(/^\s*"([^"]+@[^"]+)"\s*:\s*"([^"]+)"/gm)].map((m) => [m[1], m[2]]),
);
const lock = yaml.load(readFileSync(lockfile, "utf8"));

const nameAndVersion = (key) => {
  const match = key.match(/^(@?[^@]+)@([^(]+)/);
  return match ? { name: match[1], version: match[2] } : undefined;
};

// Packages in the lockfile that depend on each package, as "name@version".
const dependents = {};
for (const [key, entry] of Object.entries(lock.snapshots ?? lock.packages ?? {})) {
  const parent = nameAndVersion(key);
  if (!parent) continue;
  for (const field of ["dependencies", "optionalDependencies"]) {
    for (const child of Object.keys(entry?.[field] ?? {})) {
      (dependents[child] ??= new Set()).add(`${parent.name}@${parent.version}`);
    }
  }
}

// Rush projects that depend on each package directly, with the range they request.
const projectRanges = {};
for (const [project, entry] of Object.entries(lock.importers ?? {})) {
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    for (const [child, spec] of Object.entries(entry?.[field] ?? {})) {
      (projectRanges[child] ??= []).push({ project, range: spec.specifier });
    }
  }
}

const registryCache = new Map();
async function manifest(name, version) {
  const key = `${name}@${version}`;
  if (!registryCache.has(key)) {
    const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}/${version}`);
    registryCache.set(key, response.ok ? await response.json() : undefined);
  }
  return registryCache.get(key);
}

const allows = (range, selector) => {
  try {
    return semver.intersects(range, selector);
  } catch {
    return true;
  }
};

(async () => {
  const removable = [];
  const needed = [];
  const notUsed = [];

  for (const [overrideKey, target] of Object.entries(overrides)) {
    const at = overrideKey.lastIndexOf("@");
    const name = overrideKey.slice(0, at);
    const selector = overrideKey.slice(at + 1);
    const label = `${overrideKey}: ${target}`;

    const parents = [...(dependents[name] ?? [])];
    const projects = projectRanges[name] ?? [];
    console.log(`Override: ${label}`);

    if (parents.length === 0 && projects.length === 0) {
      console.log("  ⚠️  Not in dependency tree → can be removed\n");
      notUsed.push(label);
      continue;
    }

    const blocking = [];
    const peerOnly = [];
    for (const parent of parents) {
      const { name: parentName, version } = nameAndVersion(parent);
      const meta = await manifest(parentName, version);
      if (!meta) {
        blocking.push(`${parent} (no registry data, check by hand)`);
        continue;
      }
      for (const field of ["dependencies", "optionalDependencies"]) {
        const range = meta[field]?.[name];
        if (range && allows(range, selector)) blocking.push(`${parent} ${field} ${range}`);
      }
    }
    // The lockfile stores peer ranges after overrides are applied, so read the real range from
    // the registry.
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
      if (!entry?.peerDependencies?.[name]) continue;
      const info = nameAndVersion(key);
      const meta = info && (await manifest(info.name, info.version));
      const range = meta?.peerDependencies?.[name];
      if (!range || allows(range, selector)) peerOnly.push(`${key} peerDependencies ${range ?? "(no registry data)"}`);
    }
    const unsafeProjects = projects.filter((p) => allows(p.range, selector));
    for (const p of unsafeProjects) blocking.push(`project ${p.project} ${p.range}`);
    blocking.push(...new Set(peerOnly));

    if (blocking.length === 0) {
      console.log("  ✅ No depending package allows a version this override covers → can be removed\n");
      removable.push(label);
    } else {
      console.log("  🔒 Still needed. Ranges that allow a covered version:");
      for (const line of blocking.slice(0, 5)) console.log(`     ${line}`);
      if (blocking.length > 5) console.log(`     … and ${blocking.length - 5} more`);
      console.log("");
      needed.push(label);
    }
  }

  console.log("========================================\n");
  console.log(`✅ Removable (${removable.length}):`);
  for (const o of removable) console.log(`   ${o}`);
  console.log(`\n⚠️  Not in dependency tree - removable (${notUsed.length}):`);
  for (const o of notUsed) console.log(`   ${o}`);
  console.log(`\n🔒 Still needed (${needed.length}):`);
  for (const o of needed) console.log(`   ${o}`);
  console.log("\nAfter removing an override, run 'rush update --full' and 'rush audit'.");
  console.log("See DEPENDENCY_OVERRIDES.md for details");
})();
EOF_NODE
