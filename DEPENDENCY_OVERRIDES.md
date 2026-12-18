# Dependency Overrides and .npmrc Customizations

This project uses Rush with pnpm workspaces. Dependency overrides and `.npmrc` customizations are configured
centrally in `common/config/rush/` to address security vulnerabilities and ensure compatibility.

## Configuration Files

| File                                                                         | Purpose                                                                    |
|------------------------------------------------------------------------------|----------------------------------------------------------------------------|
| [`common/config/rush/pnpm-config.json`](common/config/rush/pnpm-config.json) | Contains `globalOverrides` to force specific dependency versions           |
| [`common/config/rush/.npmrc`](common/config/rush/.npmrc)                     | Contains `minimum-release-age` and `minimum-release-age-exclude` entries for Rush-managed installs |

### Why no root `.npmrc` is required in this repo

All CI workflows use Rush wrappers (`rush install`, `rush update`) — there are no direct `pnpm install` calls
in `.github/workflows/`. Rush always uses `common/config/rush/.npmrc` for installs, so a root `.npmrc` is
not needed.

This is different from repos where workflows invoke `pnpm` directly in nested workspaces.

## 1. Global Overrides in `pnpm-config.json`

### Purpose

Overrides in the `globalOverrides` field force specific versions of transitive dependencies across the entire
monorepo, typically to patch security vulnerabilities.

**Important:** Overrides only affect **vulnerable** version ranges. Newer safe versions are
NOT affected and will be used as-is.

### Current overrides

See [`common/config/rush/pnpm-config.json`](common/config/rush/pnpm-config.json) — each override has an
inline comment with the CVE/GHSA reference and reason. They look like this:

```jsonc
"globalOverrides": {
  // Fix ReDoS vulnerability (GHSA-xxxx-yyyy-zzzz)
  "example-lib@<2.3.1": "2.3.1",
  // Fix prototype pollution - only affects 2.x range (GHSA-aaaa-bbbb-cccc)
  "another-lib@>=2.0.0 <2.5.0": "2.5.0"
}
```

### Accepted audit findings

- `glob` 7.2.3 (GHSA-c6wh-w8c3-cv3g, moderate): comes from jest's coverage tooling (`@rushstack/heft-jest-plugin` →
  `babel-plugin-istanbul` → `test-exclude`), used only by `rail/data-dump` tests. There is no fixed 7.x release and
  `test-exclude` depends on the 7.x API, so an override to 14.x would break it. Accepted on 2026-12-18 until
  `rail/data-dump` moves from jest to vitest.

## 2. Minimum Release Age Exclusions

### Purpose

The `minimum-release-age=10080` setting (7 days) prevents installation of very recent packages. Exclusions
allow security patches to be installed immediately.

### Current exclusions

See [`common/config/rush/.npmrc`](common/config/rush/.npmrc) — each temporary exclusion has a comment with
the release date and a `remove after` date. They look like this:

```
# Internal packages - always allow latest
minimum-release-age-exclude[]=@digitraffic/common

# Security vulnerability fixes - temporary exclusions for packages newer than 7 days
# Released 2026-08-05 - remove after 2026-08-12:
minimum-release-age-exclude[]=example-lib@2.3.1
# example-lib2: version-specific exclude doesn't work, use package name only
minimum-release-age-exclude[]=example-lib2
```

```bash
# Find exclusions due for review
grep -n "remove after" common/config/rush/.npmrc
```

### Notes on version-specific excludes

- `minimum-release-age-exclude[]=package@version` — works when `globalOverrides` pins that exact version
- `minimum-release-age-exclude[]=package` (no version) — use when upstream directly requires the version,
  bypassing the globalOverrides intercept (e.g., `json-schema-to-typescript` directly requiring `js-yaml@^4.1.0`)

### Correct Format for Multiple Versions

When excluding multiple versions of the same package, use the `||` syntax:
```
minimum-release-age-exclude[]=package@1.0.0 || 2.0.0 || 3.0.0
```

**NOT** separate lines like:
```
# WRONG - use || instead
minimum-release-age-exclude[]=package@1.0.0
minimum-release-age-exclude[]=package@2.0.0
```

## 3. How to Check If Overrides/Exclusions Can Be Removed

An override can be removed only when every package that depends on the overridden package requests a range that
excludes the versions the override covers. A clean `rush audit` or a successful `rush update --full` is not enough on
its own: they only check the versions pnpm picked today, and a range like `^14.0.3` still allows a vulnerable 14.0.4 to
be picked later.

Ranges in `peerDependencies` count too. A peer range can be ignored only when every Rush project that uses the package
with that peer depends on the overridden package directly with a safe version, because pnpm gives peers the project's
own copy. A direct dependency in one project does not cover the other projects. A direct dependency never helps when a
package lists the overridden package in `dependencies` or `optionalDependencies`, because pnpm can still install a
separate, vulnerable copy for that package.

### Quick check with helper script

```bash
./check-global-overrides.sh
```

For each override this lists the depending packages whose requested range (`dependencies`, `optionalDependencies` or
`peerDependencies`, read from the npm registry) still allows a version the override covers. Overrides with no such
package are reported as removable. It needs `rush install` to have been run and network access to the npm registry.
The peer exception above is not applied by the script; check it by hand.

### Step 1: Check if upstream dependencies have updated

```bash
# Check what depends on the overridden package
cd common/temp
pnpm why <package>
```

### Step 2: Check package ages

```bash
# Check when a package was published
npm info <package>@<version> time --json
```

If the package is older than 7 days, the `minimum-release-age-exclude` entry can be removed.

### Step 3: Test removal of an override

Only for overrides that pass the range check above.

1. Comment out the override in `common/config/rush/pnpm-config.json`
2. Comment out the corresponding exclusion in `common/config/rush/.npmrc`
3. Run:
   ```bash
   rush update --full
   ```
4. If it fails with `ERR_PNPM_NO_MATURE_MATCHING_VERSION`, the exclusion is still needed
5. Run `rush audit`, `rush rebuild` and tests to ensure nothing breaks

### Step 4: Check for new vulnerabilities

```bash
rush audit
```

For machine-readable output or other pnpm-specific flags:

```bash
cd common/temp
pnpm audit --json > audit-report.json
pnpm audit
```

### Step 5: Review each override individually

For each override in `common/config/rush/pnpm-config.json`:

a. **Check the CVE** (if listed in the comment):
   - Visit https://nvd.nist.gov/ or https://github.com/advisories
   - Verify which versions are affected and which version fixes it

b. **Check current usage**:
   ```bash
   grep "^  /<package>@" common/temp/pnpm-lock.yaml
   ```

c. **Check npm for latest**:
   ```bash
   npm view <package> versions --json | jq '.[-10:]'
   ```

d. **Check the requested ranges** of every package that depends on it (`./check-global-overrides.sh`, or
   `pnpm view <parent>@<version> --json`). If any range still allows a covered version, keep the override.

e. **Try removing the override** (only if step d passed):
   1. Comment out the line in `pnpm-config.json`
   2. Run: `rush update --full`
   3. Run: `rush audit`
   4. Run: `rush rebuild`
   5. If no vulnerabilities appear and build succeeds, the override can be removed

### Step 6: Bulk testing (advanced)

Only for overrides that pass the range check above.

```bash
# 1. Create a backup
cp common/config/rush/pnpm-config.json common/config/rush/pnpm-config.json.backup

# 2. Comment out overrides you want to test, then:
rush purge
rush update --full
rush audit
rush rebuild

# 3. If problems, restore backup
# cp common/config/rush/pnpm-config.json.backup common/config/rush/pnpm-config.json
```

## 4. How to Add New Overrides

### When to add an override

- A transitive dependency has a known security vulnerability
- Upstream packages haven't updated to require the patched version
- You need to force a specific version across the monorepo

### Steps to add a new override

1. **Add the override to `common/config/rush/pnpm-config.json`:**

   ```jsonc
   "globalOverrides": {
     // ... existing overrides ...

     // Fix ReDoS vulnerability in example-lib (GHSA-xxxx-yyyy-zzzz)
     "example-lib@<2.3.1": "2.3.1"
   }
   ```

   Use a version range that covers only the vulnerable versions. Check the advisory for the exact range:
   - `"<2.3.1"` — all versions below 2.3.1 are vulnerable
   - `">=2.0.0 <2.3.1"` — only the 2.x range is vulnerable (1.x is separately maintained or unaffected)

2. **Add exclusion to `common/config/rush/.npmrc`** (only if the safe version is < 7 days old):

   ```
   # Released 2026-08-05 - remove after 2026-08-12:
   minimum-release-age-exclude[]=example-lib@2.3.1
   ```

   If upstream directly requires the version (version-specific exclude won't intercept it), use package name only:

   ```
   # Released 2026-08-05 - remove after 2026-08-12:
   minimum-release-age-exclude[]=example-lib
   ```

3. **Update this document** if the behavior or structure changes

4. **Test:**
   ```bash
   rush update --full
   rush rebuild
   ```

## 5. Upgrading Dependencies to Latest Versions

Use [`./update-deps.sh`](README.md#update-dependencies-for-all-projects) for
dependency updates. It selects versions using a 7-day cooldown. The Rush
setting `minimum-release-age=10080` also prevents `rush update` from resolving
too-new versions.

Do not use `rush upgrade-interactive` for routine updates: it can select
versions younger than the cooldown, after which `rush update` will fail with
`ERR_PNPM_NO_MATURE_MATCHING_VERSION`. If a security fix must be installed
before the cooldown expires, add an exclusion as described in
[section 2](#2-minimum-release-age-exclusions).

See the root README for the update commands, post-update audit/build checks,
and how to update versions without installing.

## 6. Review Schedule

- Review overrides and exclusions monthly or when upgrading major dependencies
- Find temporary exclusions due for removal:
  ```bash
  grep -n "remove after" common/config/rush/.npmrc
  ```
- Run `./check-global-overrides.sh` to see which overrides depending packages still need

---

For further questions, refer to:

- [pnpm overrides documentation](https://pnpm.io/package_json#pnpmoverrides)
- [Rush pnpm-config.json documentation](https://rushjs.io/pages/configs/pnpm-config_json/)
- [pnpm minimum-release-age](https://pnpm.io/settings#minimumreleageage)
