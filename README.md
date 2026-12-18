# Digitraffic AWS CDK projects

This project contains CDK applications for the
[Digitraffic](https://www.digitraffic.fi) project.

Projects are categorized as:

- projects under other are generic, e.g. swagger-joiner
- projects under road or marine are related to a mode of transport, e.g.
  road/variable-signs

## Links

- [Developer guide](DEVELOPMENT.md)
- [Architecture](ARCHITECTURE.md)
- [Conventions](CONVENTIONS.md)

Digitraffic is operated by [Fintraffic](https://www.fintraffic.fi)

## TL;DR

### Init rush, (e.g., installs Git hooks).

```shell
rush install
rush update-autoinstaller --name rush-command-line-tools
rush update
```

### Update dependencies for all projects

Use `./update-deps.sh` to update dependencies. By default, it updates all
eligible dependencies outside the 7-day release cooldown, excluding
`typescript` and `@types/node`. It also updates `@digitraffic/common` to npm's
latest version; that package is intentionally excluded from the cooldown.
The script then runs `rush update --full`, updates the Rush command-line
autoinstaller, and runs `rush install`. It does not build or test projects.
Running `rush update` alone resolves dependencies within the existing version
ranges; use this script to update those ranges.

Without arguments, the script updates all packages. To update only selected
packages, pass a package filter as the first argument:

```shell
./update-deps.sh                          # All packages, including AWS SDK and CDK
./update-deps.sh '/^@?aws-cdk/'           # Only AWS CDK packages
./update-deps.sh '/^@aws-sdk\//'          # Only AWS SDK packages
./update-deps.sh '/^(vitest|esbuild)$/'   # Only specific packages
```

After updating, review the changes, then run `rush audit`, `rush rebuild`, and
the relevant tests. The script skips the `lib/` subtree; update
`lib/digitraffic-common` in its source repository.

**Check global overrides still needed**

```shell
./check-global-overrides.sh
```

An override can be removed only when every package that depends on the overridden package requests a range that
excludes the vulnerable versions; a clean `rush audit` is not enough on its own.
For the full review process, see [DEPENDENCY_OVERRIDES.md](DEPENDENCY_OVERRIDES.md).

**Advanced: Environment variables**

```shell
# Customize cooldown and target strategy for update-deps.sh
COOLDOWN_DAYS=7 TARGET=greatest ./update-deps.sh
```

**Advanced: update versions without installing**

```shell
SKIP_RUSH_UPDATE=1 ./update-deps.sh

# Run these after reviewing package.json changes:
rush update --full
rush update-autoinstaller --name rush-command-line-tools
rush install
```

The cdk repo also has `rush repo:update-deps-mature`, which runs the same
script with `SKIP_RUSH_UPDATE=1`.

### Update toolchain (Node, Rush, pnpm, CDK CLI)

When updating the toolchain versions, update these files manually:

**1. Node.js version**

Check latest versions with **individual release dates**:
- [Node.js releases on GitHub](https://github.com/nodejs/node/releases) - Each release with exact date
  - Find "Version 24." to find the latest 24.x release (e.g., 24.18.1)
- [Node.js v24.x changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V24.md) - Detailed v24 release history with dates
- [Node.js release schedule](https://github.com/nodejs/release#release-schedule) - LTS timeline

Edit [.node-version](.node-version):
```
24.18.1
```

**2. Rush and pnpm versions**

Check latest versions with release dates:
- [Rush on npm](https://www.npmjs.com/package/@microsoft/rush?activeTab=versions) - Version history with dates
- [pnpm on npm](https://www.npmjs.com/package/pnpm?activeTab=versions) - Version history with dates

Edit [rush.json](rush.json):
```json
{
  "nodeSupportedVersionRange": ">=24.0.0 <25.0.0",
  "rushVersion": "5.178.0",
  "pnpmVersion": "10.33.0"
}
```

**3. CDK CLI version**

Check latest versions with release dates:
- [aws-cdk CLI on npmjs](https://www.npmjs.com/package/aws-cdk?activeTab=versions) - CLI version history

> **Note:** This is only for the CLI tool used in deployment scripts. The CDK library (`aws-cdk-lib`) in package.json is updated automatically via `./update-deps.sh`.

Edit [scripts/cdk-diff-and-deploy.sh](scripts/cdk-diff-and-deploy.sh) for CLI version:
```bash
CDK_VERSION=2.1134.0
```

**4. After toolchain updates**

```shell
rush update --full
rush update-autoinstaller --name rush-command-line-tools
rush rebuild
```

### Update digitraffic-common subtree

The `lib/digitraffic-common` is a git subtree from the [digitraffic-common repository](https://github.com/tmfg/digitraffic-common).

**Note:** Projects consume `@digitraffic/common` as an npm package, not directly from the subtree.

**Pull latest changes from common repository:**

```shell
# Pull latest common changes
rush common-subtree -c pull -r master

# Commit the subtree update
git add lib/digitraffic-common
git commit -m "Update digitraffic-common subtree"
```

**Push changes to common repository:**

If you made changes to files under `lib/digitraffic-common`:

```shell
# Push changes back to common repository
rush common-subtree -c push -r master
```

See full guide: [Digitraffic-common maintenance](https://finrail.atlassian.net/wiki/spaces/DT/pages/2664530424/Digitraffic-common)

### Format

```shell
rush format:package-json
rush format:fix
```

### Diff and deploy

Run in the project directory. See the project's `package.json` for the
available `<app>-<env>` scripts.

```shell
rushx cdk-diff-<app>-<env>
rushx cdk-deploy-<app>-<env>
```

The scripts build the project and its workspace dependencies first if they
changed after the last build. To only build, run `rush build:if-stale`. See
[scripts/README.md](scripts/README.md).

## Rush commands

Global Rush commands are configured in
[command-line.json](common/config/rush/command-line.json)

You can list them with:

```shell
rush --help
```
