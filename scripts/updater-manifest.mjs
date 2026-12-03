#!/usr/bin/env node
// Writes the desktop updater's manifest (latest.json) for a release, from the signed bundles that
// .github/workflows/desktop-bundles.yml collects into one folder.
// Usage: node scripts/updater-manifest.mjs <bundles folder> <tag> <owner/repo> > latest.json
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, tag, repo] = process.argv.slice(2);
if (!dir || !tag || !repo) {
  console.error('usage: updater-manifest.mjs <bundles folder> <tag> <owner/repo>');
  process.exit(2);
}

const files = readdirSync(dir);
const signed = (suffix, optional = false) => {
  const matches = files.filter((f) => f.endsWith(suffix) && files.includes(`${f}.sig`));
  if (optional && matches.length === 0) return undefined;
  if (matches.length !== 1) {
    throw new Error(`expected one signed *${suffix} in ${dir}, found ${matches.length}`);
  }
  const name = matches[0];
  return {
    signature: readFileSync(join(dir, `${name}.sig`), 'utf8').trim(),
    url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`,
  };
};

// The updater looks for `<os>-<arch>-<installer>` first, then `<os>-<arch>`.
const mac = signed('_universal.app.tar.gz');
const nsis = signed('-setup.exe');
// Prereleases have no MSI (see desktop-bundles.yml).
const msi = signed('.msi', true);
const appimage = signed('.AppImage');

const manifest = {
  version: tag.replace(/^v/, ''),
  notes: `https://github.com/${repo}/releases/tag/${tag}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'darwin-aarch64': mac,
    'darwin-x86_64': mac,
    'darwin-aarch64-app': mac,
    'darwin-x86_64-app': mac,
    'windows-x86_64': nsis,
    'windows-x86_64-nsis': nsis,
    'windows-x86_64-msi': msi,
    'linux-x86_64': appimage,
    'linux-x86_64-appimage': appimage,
  },
};
if (!msi) delete manifest.platforms['windows-x86_64-msi'];
process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
