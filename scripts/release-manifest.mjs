#!/usr/bin/env node
/**
 * Writes download-site/version.json — what the in-app updater reads to decide
 * whether a newer build exists.
 *
 * It is generated rather than hand-edited because the three version fields and
 * the APK's hash have to agree with the APK actually sitting in download-site/.
 * A manifest that claims a version the APK does not carry sends every device
 * into a download loop: it installs, still reports the old version, and offers
 * the same update again.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * SHA-256 of the certificate every release must carry. Android installs an
 * update only over a copy signed with the same key, so publishing any other
 * makes the update button fail on every TV that has Movway.
 */
const SIGNER = "502d98845180609e422efa9caeff5a1ff982bcafdb76cb77691a2e21b7dd0d8a";

/** The certificate an APK is signed with, by the Android SDK's own tool. */
function signerOf(apk) {
  const local = join(root, "android", "local.properties");
  const sdks = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    existsSync(local) ? readFileSync(local, "utf8").match(/^sdk\.dir=(.+)$/m)?.[1].trim() : null,
    join(homedir(), "Library/Android/sdk"),
    join(homedir(), "Android/Sdk"),
  ];
  const tools = sdks.filter(Boolean).map((sdk) => join(sdk, "build-tools")).find(existsSync);
  if (!tools) throw new Error("Android build-tools not found, so the APK's signature can't be checked. Set ANDROID_HOME.");
  const newest = readdirSync(tools).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
  const report = execFileSync(join(tools, newest, "apksigner"), ["verify", "--print-certs", apk], { encoding: "utf8" });
  return report.match(/certificate SHA-256 digest: ([0-9a-f]{64})/)?.[1];
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apkPath = join(root, "download-site", "movway.apk");

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const gradle = readFileSync(join(root, "android/app/build.gradle"), "utf8");

const versionCode = Number(gradle.match(/versionCode\s+(\d+)/)?.[1]);
const versionName = gradle.match(/versionName\s+"([^"]+)"/)?.[1];

if (!Number.isFinite(versionCode)) throw new Error("versionCode not found in build.gradle");
if (versionName !== pkg.version) {
  throw new Error(
    `version mismatch: package.json ${pkg.version} vs build.gradle ${versionName}. ` +
      "Both must move together, along with the chip in download-site/index.html."
  );
}

const signer = signerOf(apkPath);
if (signer !== SIGNER) {
  throw new Error(
    `movway.apk is signed with ${signer}, not Movway's key. No TV that has Movway could install it. ` +
      "Put movway-release.keystore and keystore.properties in android/, build again and copy the new APK."
  );
}

const apk = readFileSync(apkPath);
const manifest = {
  version: pkg.version,
  versionCode,
  // Served straight from the repo: it is public, it is already where shipping
  // pushes the APK, and it needs no deploy of its own to be current.
  apk: "https://raw.githubusercontent.com/samog76/movway/main/download-site/movway.apk",
  sha256: createHash("sha256").update(apk).digest("hex"),
  size: statSync(apkPath).size,
};

const out = join(root, "download-site", "version.json");
writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log(`version.json → ${manifest.version} (code ${manifest.versionCode}), ${manifest.size} bytes`);
console.log(`sha256 ${manifest.sha256}`);
