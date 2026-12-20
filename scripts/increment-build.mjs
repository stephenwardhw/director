import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const buildInfoPath = path.join(rootDir, 'build-info.json');
const pkgPath = path.join(rootDir, 'package.json');

const current = fs.existsSync(buildInfoPath)
  ? JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'))
  : { major: 1, minor: 0, patch: 0 };

const nextPatch = Number.isInteger(current.patch) ? current.patch + 1 : 1;
const version = `1.0.${nextPatch}`;
const nextInfo = {
  major: 1,
  minor: 0,
  patch: nextPatch,
  version,
  builtAt: new Date().toISOString(),
};

fs.writeFileSync(buildInfoPath, JSON.stringify(nextInfo, null, 2) + '\n', 'utf8');

if (fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = version;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

console.log(`[Director] Build number updated to v${version}`);
