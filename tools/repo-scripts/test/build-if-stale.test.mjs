import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const checkerPath = join(repoRoot, "common/scripts/build-if-stale.mjs");

test("hashes generated files after build and keeps pre-build source hashes", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "build-if-stale-"));
  const projectFolder = join(fixtureRoot, "app");
  const buildCountPath = join(fixtureRoot, "build-count");
  const generatedPath = join(projectFolder, "src/generated.html");
  const sourcePath = join(projectFolder, "src/input.txt");
  const editDuringBuildPath = join(fixtureRoot, "edit-during-build");

  try {
    mkdirSync(join(projectFolder, "config"), { recursive: true });
    mkdirSync(join(projectFolder, "src"), { recursive: true });
    writeFileSync(
      join(fixtureRoot, "rush.json"),
      JSON.stringify({
        projects: [{ packageName: "test-project", projectFolder: "app" }],
      }),
    );
    writeFileSync(
      join(projectFolder, "package.json"),
      JSON.stringify({ name: "test-project" }),
    );
    writeFileSync(
      join(projectFolder, "config/rush-project.json"),
      JSON.stringify({
        operationSettings: [
          { operationName: "build", outputFolderNames: ["dist"] },
        ],
      }),
    );
    writeFileSync(
      join(projectFolder, "config/build-if-stale.json"),
      JSON.stringify({ generatedOutputFileNames: ["src/generated.html"] }),
    );
    writeFileSync(sourcePath, "initial source");
    writeFileSync(generatedPath, "old generated output");
    mkdirSync(join(fixtureRoot, "common/scripts"), { recursive: true });
    writeFileSync(
      join(fixtureRoot, "common/scripts/install-run-rush.js"),
      `
        const fs = require("node:fs");
        const path = require("node:path");
        const root = process.cwd();
        const countPath = path.join(root, "build-count");
        const count = Number(fs.existsSync(countPath) ? fs.readFileSync(countPath, "utf8") : "0") + 1;
        fs.writeFileSync(countPath, String(count));
        const app = path.join(root, "app");
        const source = path.join(app, "src/input.txt");
        fs.mkdirSync(path.join(app, "dist"), { recursive: true });
        fs.writeFileSync(path.join(app, "dist/bundle.js"), "built");
        fs.writeFileSync(path.join(app, "src/generated.html"), "generated from " + fs.readFileSync(source, "utf8"));
        if (fs.existsSync(path.join(root, "edit-during-build"))) {
          fs.writeFileSync(source, "edited during build");
          fs.unlinkSync(path.join(root, "edit-during-build"));
        }
      `,
    );
    execFileSync("git", ["init", "-q"], { cwd: fixtureRoot });

    const runChecker = () => {
      const env = { ...process.env };
      delete env.RUSH_INVOKED_FOLDER;
      const result = spawnSync("node", [checkerPath], {
        cwd: projectFolder,
        encoding: "utf8",
        env,
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      return result.stdout;
    };
    const buildCount = () => Number(readFileSync(buildCountPath, "utf8"));

    runChecker();
    assert.equal(buildCount(), 1);
    runChecker();
    assert.equal(buildCount(), 1, "generated output should not trigger another build");

    unlinkSync(generatedPath);
    runChecker();
    assert.equal(buildCount(), 2, "a missing generated output should trigger a build");
    assert.equal(readFileSync(generatedPath, "utf8"), "generated from initial source");

    writeFileSync(sourcePath, "changed before build");
    writeFileSync(editDuringBuildPath, "");
    runChecker();
    assert.equal(buildCount(), 3);
    assert.equal(readFileSync(sourcePath, "utf8"), "edited during build");

    runChecker();
    assert.equal(buildCount(), 4, "an input changed during build must trigger another build");
    runChecker();
    assert.equal(buildCount(), 4);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});
