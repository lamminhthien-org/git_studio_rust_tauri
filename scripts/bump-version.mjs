#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const FILES = {
  packageJson: path.join(rootDir, "package.json"),
  tauriConf: path.join(rootDir, "src-tauri", "tauri.conf.json"),
  cargoToml: path.join(rootDir, "src-tauri", "Cargo.toml"),
};

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) {
    throw new Error(`Invalid semver version: "${version}"`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function formatSemver({ major, minor, patch }) {
  return `${major}.${minor}.${patch}`;
}

function getNextVersion(currentVersion, bumpArg) {
  if (!bumpArg) {
    throw new Error(
      "Usage: node scripts/bump-version.mjs <patch|minor|major|x.y.z>"
    );
  }

  const parsed = parseSemver(currentVersion);

  switch (bumpArg) {
    case "patch":
      return formatSemver({ ...parsed, patch: parsed.patch + 1 });
    case "minor":
      return formatSemver({ ...parsed, minor: parsed.minor + 1, patch: 0 });
    case "major":
      return formatSemver({ major: parsed.major + 1, minor: 0, patch: 0 });
    default:
      parseSemver(bumpArg);
      return bumpArg.trim();
  }
}

function updateJsonVersion(filePath, nextVersion) {
  const content = fs.readFileSync(filePath, "utf8");
  const json = JSON.parse(content);
  json.version = nextVersion;
  fs.writeFileSync(filePath, JSON.stringify(json, null, 2) + "\n", "utf8");
}

function updateCargoTomlVersion(filePath, nextVersion) {
  const content = fs.readFileSync(filePath, "utf8");
  const versionRegex = /^(version\s*=\s*")([^"]+)(")/m;
  if (!versionRegex.test(content)) {
    throw new Error(`Could not find package version in ${filePath}`);
  }
  const updated = content.replace(versionRegex, `$1${nextVersion}$3`);
  fs.writeFileSync(filePath, updated, "utf8");
}

function main() {
  const bumpArg = process.argv[2];
  const pkg = JSON.parse(fs.readFileSync(FILES.packageJson, "utf8"));
  const currentVersion = pkg.version;
  const nextVersion = getNextVersion(currentVersion, bumpArg);

  updateJsonVersion(FILES.packageJson, nextVersion);
  updateJsonVersion(FILES.tauriConf, nextVersion);
  updateCargoTomlVersion(FILES.cargoToml, nextVersion);

  console.log(`Bumped version: ${currentVersion} -> ${nextVersion}`);
  console.log("Updated files:");
  console.log(`- ${path.relative(rootDir, FILES.packageJson)}`);
  console.log(`- ${path.relative(rootDir, FILES.tauriConf)}`);
  console.log(`- ${path.relative(rootDir, FILES.cargoToml)}`);
}

main();
