#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    args[key] = value;
    i += 1;
  }
  return args;
}

function requireArg(args, key) {
  const val = args[key];
  if (!val) {
    throw new Error(`Missing required argument --${key}`);
  }
  return val;
}

function renderCask({ version, assetVersion, tag, repo, macosArm64Sha256, macosAmd64Sha256 }) {
  const releaseTag = tag === `v${version}` ? "v#{version}" : tag;
  const fileVersion = assetVersion === version ? "#{version}" : assetVersion;
  return `cask "git-studio" do
  arch arm: "arm64", intel: "amd64"

  version "${version}"
  sha256 arm:   "${macosArm64Sha256}",
         intel: "${macosAmd64Sha256}"

  url "https://github.com/${repo}/releases/download/${releaseTag}/Git-Studio_${fileVersion}_macos_#{arch}.dmg"
  name "Git Studio"
  desc "Fast, cross-platform Git client built with Rust & Tauri v2"
  homepage "https://github.com/${repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "Git Studio.app"

  zap trash: [
    "~/Library/Application Support/com.gitstudio.mac",
    "~/Library/Caches/com.gitstudio.mac",
    "~/Library/Preferences/com.gitstudio.mac.plist",
    "~/Library/Saved Application State/com.gitstudio.mac.savedState",
  ]
end
`;
}

function renderFormula({ version, assetVersion, tag, repo, linuxAmd64Sha256, linuxArm64Sha256 }) {
  const releaseTag = tag === `v${version}` ? "v#{version}" : tag;
  const fileVersion = assetVersion === version ? "#{version}" : assetVersion;
  return `class GitStudio < Formula
  desc "Fast, cross-platform Git client built with Rust & Tauri v2"
  homepage "https://github.com/${repo}"
  version "${version}"

  depends_on :linux

  on_linux do
    on_intel do
      url "https://github.com/${repo}/releases/download/${releaseTag}/Git-Studio_${fileVersion}_linux_amd64.AppImage"
      sha256 "${linuxAmd64Sha256}"
    end

    on_arm do
      url "https://github.com/${repo}/releases/download/${releaseTag}/Git-Studio_${fileVersion}_linux_arm64.AppImage"
      sha256 "${linuxArm64Sha256}"
    end
  end

  def install
    appimage = Dir["Git-Studio_*.AppImage"].first
    chmod 0755, appimage
    libexec.install appimage => "git-studio.AppImage"
    (bin/"git-studio").write <<~EOS
      #!/bin/bash
      exec "#{libexec}/git-studio.AppImage" "$@"
    EOS
  end

  test do
    assert_predicate libexec/"git-studio.AppImage", :exist?
    assert_predicate bin/"git-studio", :executable?
  end
end
`;
}

function main() {
  const args = parseArgs(process.argv);
  const version = requireArg(args, "version").replace(/^v/, "");
  const assetVersion = (args["asset-version"] || version).replace(/^v/, "");
  const tag = args.tag || `v${version}`;
  const repo = args.repo || "lamminhthien-org/git_studio_rust_tauri";
  const outDir = requireArg(args, "out-dir");

  const macosArm64Sha256 = requireArg(args, "macos-arm64-sha256");
  const macosAmd64Sha256 = requireArg(args, "macos-amd64-sha256");
  const linuxAmd64Sha256 = requireArg(args, "linux-amd64-sha256");
  const linuxArm64Sha256 = requireArg(args, "linux-arm64-sha256");

  const casksDir = path.join(outDir, "Casks");
  const formulaDir = path.join(outDir, "Formula");
  fs.mkdirSync(casksDir, { recursive: true });
  fs.mkdirSync(formulaDir, { recursive: true });

  const caskPath = path.join(casksDir, "git-studio.rb");
  const formulaPath = path.join(formulaDir, "git-studio.rb");

  fs.writeFileSync(
    caskPath,
    renderCask({ version, assetVersion, tag, repo, macosArm64Sha256, macosAmd64Sha256 }),
    "utf8",
  );
  fs.writeFileSync(
    formulaPath,
    renderFormula({ version, assetVersion, tag, repo, linuxAmd64Sha256, linuxArm64Sha256 }),
    "utf8",
  );

  console.log(`Generated ${caskPath}`);
  console.log(`Generated ${formulaPath}`);
}

main();
