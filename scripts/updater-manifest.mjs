#!/usr/bin/env node
// Builds latest.json for the Tauri updater from the signed CI artifacts.
// Usage: node scripts/updater-manifest.mjs <artifacts-dir> <tag> <owner/repo>
// Prints the manifest, or exits with code 2 when no signed updater files exist
// (e.g. the signing key secret is not configured).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const [dir, tag, repo] = process.argv.slice(2);
if (!dir || !tag || !repo) {
  console.error('usage: updater-manifest.mjs <artifacts-dir> <tag> <owner/repo>');
  process.exit(1);
}

function walk(d) {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(dir);
const signed = (pattern) => {
  const file = files.find((f) => pattern.test(basename(f)) && files.includes(`${f}.sig`));
  if (!file) return null;
  return {
    signature: readFileSync(`${file}.sig`, 'utf8').trim(),
    url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(basename(file))}`,
  };
};

const platforms = {};
const windows = signed(/-setup\.exe$/i);
const mac = signed(/\.app\.tar\.gz$/i);
const linux = signed(/\.AppImage$/i);
if (windows) platforms['windows-x86_64'] = windows;
if (mac) {
  // One universal bundle serves both Mac architectures.
  platforms['darwin-aarch64'] = mac;
  platforms['darwin-x86_64'] = mac;
}
if (linux) platforms['linux-x86_64'] = linux;

if (Object.keys(platforms).length === 0) {
  console.error('No signed updater artifacts found; skipping latest.json.');
  process.exit(2);
}

console.log(
  JSON.stringify(
    { version: tag.replace(/^v/, ''), notes: `Velune ${tag}`, pub_date: new Date().toISOString(), platforms },
    null,
    2,
  ),
);
