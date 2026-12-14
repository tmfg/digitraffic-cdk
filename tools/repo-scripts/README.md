# Repo scripts

Project contains cli-tools for usage in digitraffic mono repos.

Project workflow:

1. Create or edit cli tool in src/cli
2. Run `rushx publish:cdk` to bundle the tools and copy them to `common/scripts/`
3. Commit both the source changes and the updated bundles in `common/scripts/`

## Running cli tools

The esbuild bundles tools into a single file including all the dependencies.
Thus the cli can be invoked with `node tool.js` or if the tool has execution
permission, then it can be called directly `./tool.js`.

**NB** Node.js has to be installed in the target environment.

## Tools

### check-dependencies

Checks package.json dependencies. Run during git commit hook.

### unify-deps

Interactive tool for resolving mismatched dependency versions across the monorepo. Uses `rush check --json` to find version mismatches and prompts the user to pick the correct version for each conflict. Updates all affected `package.json` files.

Run via Rush custom command: `rush repo:unify-deps`

### build-if-stale

Builds the current project and its workspace dependencies if their sources
(including the gitignored `src/bin`) or build output changed after the last
build made by this script, or if `rush install` was run after it.
`scripts/cdk-diff-and-deploy.sh` runs it before cdk diff and deploy.

The script compares file contents with hashes it saves after each build in
`common/temp/build-if-stale/`. A project is built when:

- it has not been built by this script before
- a source file was changed, added or removed (changing only the file time
  does not count)
- a workspace dependency, such as `tools/toolchain`, changed
- a file in the saved build output was changed or removed, for example by
  `rushx clean`, `rushx build` or a Rush build cache restore. New extra files
  in the output folders are allowed.
- `rush install` was run after the build

Sources are read before the build, so a genuine source file edited during the
build causes a new build on the next run. Projects whose build writes files
outside the Rush output folders can list those paths in
`config/build-if-stale.json` as `generatedOutputFileNames`. The tool excludes
them from input hashes, saves their hashes after the build and rebuilds if they
are later changed or missing. `road/lam-history` uses this for its generated
website files and `rail/data-dump` for its Lambda layer zip. Unlisted generated
files are either inputs, which can cause one extra build after they are
regenerated, or not checked at all if Git ignores them and they are outside
`src`.

Paths are relative to the project folder:

```json
{
  "generatedOutputFileNames": ["layers/data-dump-deps.zip"]
}
```

The build is `rush rebuild --only <projects>` without the Rush build cache,
because the cache does not see `src/bin`.

Run via Rush custom command in a project folder or its subfolder:
`rush build:if-stale`. To only check, run
`node ../../common/scripts/build-if-stale.mjs --check` in the project folder. It exits
with 1 if something needs a build.
