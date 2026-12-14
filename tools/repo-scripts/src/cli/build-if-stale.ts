#!/usr/bin/env node
// Builds the project in the current directory, and its workspace dependencies,
// if their source files or build output changed after the last build made by
// this script.
// Usage, in a project folder: node ../../common/scripts/build-if-stale.mjs [--check]
//   --check  only report, exit 1 if something is stale
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

interface RushProject {
  readonly name: string;
  readonly folder: string;
}

// Content hashes by file path relative to the project folder.
type FileHashes = Record<string, string>;

interface ProjectState {
  readonly project: RushProject;
  // Undefined for projects without a build, such as the rig and toolchain.
  readonly outputFolders: string[] | undefined;
  readonly generatedOutputFileNames: string[];
  readonly inputs: FileHashes;
  // Fingerprints of the workspace dependencies by package name.
  readonly dependencies: Record<string, string>;
  // Changes when the source files of the project or its dependencies change.
  readonly fingerprint: string;
  readonly stale: boolean;
}

// Written after a successful build. Inputs are hashed before the build, so
// files changed while the build runs are seen on the next run. Outputs are
// checked too, because a plain rush build can restore old output from the
// build cache, which can't see the gitignored src/bin.
interface BuildStamp {
  readonly installedAt: number;
  readonly inputs: FileHashes;
  readonly dependencies: Record<string, string>;
  readonly outputs: FileHashes;
}

interface RushJson {
  readonly projects: { packageName: string; projectFolder: string }[];
}

interface RigJson {
  readonly rigPackageName: string;
  readonly rigProfile?: string;
}

interface RushProjectJson {
  readonly operationSettings?: {
    operationName: string;
    outputFolderNames?: string[];
  }[];
}

interface BuildIfStaleConfig {
  readonly generatedOutputFileNames?: string[];
}

interface PackageJson {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

const SKIPPED_DIRS = ["node_modules", ".heft", ".rush", "temp", "cdk.out"];

// Removes // and /* */ comments outside strings, so JSONC can be parsed.
function parseJsonc<T>(text: string): T {
  let result = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index);
    const next = text.charAt(index + 1);
    if (inString) {
      result += char;
      if (char === "\\") {
        result += next;
        index++;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
      result += char;
    } else if (char === "/" && next === "/") {
      while (index < text.length && text.charAt(index) !== "\n") index++;
      result += "\n";
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 1;
    } else {
      result += char;
    }
  }
  return JSON.parse(result.replace(/,(\s*[}\]])/g, "$1")) as T;
}

function readJsonc<T>(path: string): T {
  return parseJsonc<T>(readFileSync(path, "utf8"));
}

function getRepoRoot(folder: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: folder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

function collectFiles(folder: string, skipped: Set<string>): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap(
    (entry: Dirent) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        return skipped.has(entry.name) ? [] : collectFiles(path, skipped);
      }
      return entry.isFile() ? [path] : [];
    },
  );
}

function readPackageJson(folder: string): PackageJson {
  return JSON.parse(
    readFileSync(join(folder, "package.json"), "utf8"),
  ) as PackageJson;
}

function getMtime(path: string): number {
  return statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// Files that no longer exist, such as deleted git-tracked files, are skipped.
function hashFiles(folder: string, files: string[]): FileHashes {
  return Object.fromEntries(
    files
      .filter((file) => statSync(file, { throwIfNoEntry: false })?.isFile())
      .map((file) => [
        relative(folder, file),
        createHash("sha256").update(readFileSync(file)).digest("hex"),
      ]),
  );
}

function sortedEntries(record: Record<string, string>): [string, string][] {
  return Object.entries(record).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

// Returns the first added, changed or removed entry for the log message.
function findChange(
  before: Record<string, string>,
  after: Record<string, string>,
): string | undefined {
  const changed = Object.keys(after).find(
    (name) => before[name] !== after[name],
  );
  if (changed) {
    return Object.hasOwn(before, changed)
      ? `${changed} changed`
      : `${changed} was added`;
  }
  const removed = Object.keys(before).find(
    (name) => !Object.hasOwn(after, name),
  );
  return removed ? `${removed} was removed` : undefined;
}

function readStamp(path: string): BuildStamp | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as BuildStamp;
  } catch {
    return undefined;
  }
}

class StaleChecker {
  private readonly projectsByName: Map<string, RushProject>;
  private readonly states = new Map<string, ProjectState>();
  readonly stale: ProjectState[] = [];

  constructor(
    private readonly repoRoot: string,
    private readonly installedAt: number,
    readonly projects: RushProject[],
  ) {
    this.projectsByName = new Map(
      projects.map((project) => [project.name, project]),
    );
  }

  visit(project: RushProject): ProjectState {
    const cached = this.states.get(project.name);
    if (cached) return cached;
    const dependencyStates = this.getWorkspaceDependencies(project.folder)
      .map((name) => this.projectsByName.get(name))
      .filter((dependency) => dependency !== undefined)
      .map((dependency) => this.visit(dependency));
    const outputFolders = this.getOutputFolders(project.folder);
    const generatedOutputFileNames = getGeneratedOutputFileNames(
      project.folder,
    );
    const inputs = hashFiles(
      project.folder,
      getInputFiles(
        project.folder,
        outputFolders ?? [],
        generatedOutputFileNames,
      ),
    );
    const dependencies = Object.fromEntries(
      dependencyStates.map((dependency) => [
        dependency.project.name,
        dependency.fingerprint,
      ]),
    );
    const staleDependency = dependencyStates.find(
      (dependency) => dependency.stale,
    );
    // Projects without a build pass their changes on to the projects that
    // use them through the fingerprint.
    const reason = staleDependency
      ? `dependency ${staleDependency.project.name} will be rebuilt`
      : outputFolders &&
        this.getStaleReason(project, outputFolders, inputs, dependencies);
    const state: ProjectState = {
      project,
      outputFolders,
      generatedOutputFileNames,
      inputs,
      dependencies,
      fingerprint: hashText(
        JSON.stringify([sortedEntries(inputs), sortedEntries(dependencies)]),
      ),
      stale: reason !== undefined,
    };
    if (reason && outputFolders) {
      console.log(`${project.name}: ${reason}`);
      this.stale.push(state);
    }
    this.states.set(project.name, state);
    return state;
  }

  private findRushProjectJson(folder: string): string | undefined {
    const own = join(folder, "config", "rush-project.json");
    if (existsSync(own)) return own;
    const rigJsonPath = join(folder, "config", "rig.json");
    if (!existsSync(rigJsonPath)) return undefined;
    const rig = readJsonc<RigJson>(rigJsonPath);
    const rigProject = this.projectsByName.get(rig.rigPackageName);
    if (!rigProject) return undefined;
    const fromRig = join(
      rigProject.folder,
      "profiles",
      rig.rigProfile ?? "default",
      "config",
      "rush-project.json",
    );
    return existsSync(fromRig) ? fromRig : undefined;
  }

  // Projects without rush-project.json, such as the rig and the
  // digitraffic-common subtree, are not built. CDK projects use
  // @digitraffic/common from npm, not from the subtree.
  private getOutputFolders(folder: string): string[] | undefined {
    const rushProjectJson = this.findRushProjectJson(folder);
    if (!rushProjectJson) return undefined;
    return readJsonc<RushProjectJson>(rushProjectJson).operationSettings?.find(
      (setting) => setting.operationName === "build",
    )?.outputFolderNames;
  }

  private getWorkspaceDependencies(folder: string): string[] {
    const packageJson = readPackageJson(folder);
    return Object.entries({
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
    })
      .filter(([, version]) => version.startsWith("workspace:"))
      .map(([name]) => name);
  }

  private getStaleReason(
    project: RushProject,
    outputFolders: string[],
    inputs: FileHashes,
    dependencies: Record<string, string>,
  ): string | undefined {
    const stamp = readStamp(getBuildStampPath(this.repoRoot, project));
    if (!stamp) {
      return "no earlier build by build-if-stale";
    }
    if (stamp.installedAt !== this.installedAt) {
      return "rush install was run after the last build";
    }
    const dependencyChange = findChange(stamp.dependencies, dependencies);
    if (dependencyChange) {
      return `dependency ${dependencyChange} after the last build`;
    }
    const inputChange = findChange(stamp.inputs, inputs);
    if (inputChange) {
      return `${inputChange} after the last build`;
    }
    if (Object.keys(stamp.outputs).length === 0) {
      return `no build output in ${outputFolders.join(", ")}`;
    }
    // Files added later, such as test run markers, are allowed.
    const outputChange = findChange(
      stamp.outputs,
      hashFiles(
        project.folder,
        Object.keys(stamp.outputs).map((file) => join(project.folder, file)),
      ),
    );
    return outputChange
      ? `build output ${outputChange} after the last build`
      : undefined;
  }
}

function getBuildStampPath(repoRoot: string, project: RushProject): string {
  const stampName = `${project.name.replaceAll("/", "__")}.json`;
  return join(repoRoot, "common", "temp", "build-if-stale", stampName);
}

function getGeneratedOutputFileNames(folder: string): string[] {
  const configPath = join(folder, "config", "build-if-stale.json");
  if (!existsSync(configPath)) return [];

  const config = readJsonc<BuildIfStaleConfig>(configPath);
  const fileNames = config.generatedOutputFileNames;
  if (fileNames === undefined) return [];
  if (
    !Array.isArray(fileNames) ||
    fileNames.some((name) => typeof name !== "string")
  ) {
    throw new Error(
      `Invalid generatedOutputFileNames in ${configPath}: expected an array of file paths`,
    );
  }

  return [
    ...new Set(
      fileNames.map((fileName) => {
        const absolutePath = resolve(folder, fileName);
        const relativePath = relative(folder, absolutePath);
        if (
          !relativePath ||
          relativePath === ".." ||
          relativePath.startsWith(`..${sep}`)
        ) {
          throw new Error(
            `Invalid generated output path "${fileName}" in ${configPath}: path must be inside the project`,
          );
        }
        return relativePath;
      }),
    ),
  ];
}

// Git-tracked and untracked (not ignored) files, plus everything under src,
// because src/bin is ignored but is still part of the build.
function getInputFiles(
  folder: string,
  outputFolders: string[],
  generatedOutputFileNames: string[],
): string[] {
  const skipped = new Set([...SKIPPED_DIRS, ...outputFolders]);
  const generatedOutputs = new Set(generatedOutputFileNames);
  const gitFiles = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "."],
    { cwd: folder, encoding: "utf8" },
  )
    .split("\0")
    .filter((file) => file && !skipped.has(file.split("/")[0] ?? ""))
    .map((file) => join(folder, file));
  return [
    ...new Set([...gitFiles, ...collectFiles(join(folder, "src"), skipped)]),
  ].filter((file) => !generatedOutputs.has(relative(folder, file)));
}

function getOutputFiles(
  folder: string,
  outputFolders: string[],
  generatedOutputFileNames: string[],
): string[] {
  return [
    ...new Set([
      ...outputFolders.flatMap((name) =>
        collectFiles(join(folder, name), new Set()),
      ),
      ...generatedOutputFileNames.map((name) => join(folder, name)),
    ]),
  ];
}

function buildProjects(
  repoRoot: string,
  states: ProjectState[],
  installedAt: number,
): void {
  const names = states.map((state) => state.project.name);
  console.log(`Building: ${names.join(", ")}`);
  try {
    // Rush can't see the gitignored src/bin, so it could skip the build or restore
    // old output from its cache. Rebuild without the cache to really build.
    execFileSync(
      "node",
      [
        join(repoRoot, "common", "scripts", "install-run-rush.js"),
        "rebuild",
        ...names.flatMap((name) => ["--only", name]),
      ],
      {
        cwd: repoRoot,
        stdio: "inherit",
        env: { ...process.env, RUSH_BUILD_CACHE_ENABLED: "0" },
      },
    );
  } catch (error: unknown) {
    console.error(`Build failed: ${names.join(", ")}`);
    const status = (error as { status?: number | null }).status;
    process.exit(status ?? 1);
  }
  mkdirSync(join(repoRoot, "common", "temp", "build-if-stale"), {
    recursive: true,
  });
  for (const state of states) {
    const outputs = hashFiles(
      state.project.folder,
      getOutputFiles(
        state.project.folder,
        state.outputFolders ?? [],
        state.generatedOutputFileNames,
      ),
    );
    const missingGeneratedOutputs = state.generatedOutputFileNames.filter(
      (fileName) => !Object.hasOwn(outputs, fileName),
    );
    if (missingGeneratedOutputs.length > 0) {
      console.error(
        `${state.project.name}: generated output files missing after build: ${missingGeneratedOutputs.join(", ")}`,
      );
      process.exit(1);
    }

    const stamp: BuildStamp = {
      installedAt,
      inputs: state.inputs,
      dependencies: state.dependencies,
      outputs,
    };
    writeFileSync(
      getBuildStampPath(repoRoot, state.project),
      JSON.stringify(stamp),
    );
  }
}

// The command can also be run in a subfolder of the project, such as src.
function findProject(
  projects: RushProject[],
  folder: string,
): RushProject | undefined {
  return projects
    .filter(
      (project) =>
        folder === project.folder || folder.startsWith(project.folder + sep),
    )
    .sort((left, right) => right.folder.length - left.folder.length)[0];
}

function run(): void {
  const currentFolder = realpathSync(
    // biome-ignore lint/complexity/useLiteralKeys: Comes from indexed property
    resolve(process.env["RUSH_INVOKED_FOLDER"] ?? "."),
  );
  const repoRoot = getRepoRoot(currentFolder);
  if (!repoRoot || !existsSync(join(repoRoot, "rush.json"))) {
    console.error(`Not a Rush project folder: ${currentFolder}`);
    process.exit(2);
  }
  const projects = readJsonc<RushJson>(
    join(repoRoot, "rush.json"),
  ).projects.map((project) => ({
    name: project.packageName,
    folder: join(repoRoot, project.projectFolder),
  }));
  const current = findProject(projects, currentFolder);
  if (!current) {
    console.error(`Not a Rush project folder: ${currentFolder}`);
    process.exit(2);
  }

  // Taken before the build, so an install during the build is seen next time.
  const installedAt = getMtime(
    join(repoRoot, "common", "temp", "last-install.flag"),
  );
  const checker = new StaleChecker(repoRoot, installedAt, projects);
  checker.visit(current);

  if (checker.stale.length === 0) {
    console.log(
      `${current.name} and its dependencies are up to date, no build needed.`,
    );
  } else if (process.argv.includes("--check")) {
    process.exit(1);
  } else {
    buildProjects(repoRoot, checker.stale, installedAt);
  }
}

run();
