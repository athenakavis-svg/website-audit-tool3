#!/usr/bin/env node
/* Builds extension/dist/ and the Chrome Web Store ZIP.
 *
 * The recommendation engine is not reimplemented for the extension: the
 * application's own public/app.js is copied in as lib/engine.js, so PRODUCTS,
 * TALK, matchProducts and oppGroupOf are literally the same code. The build
 * records a hash of it, and `node build.js --check` fails if dist has drifted
 * from the source, which is what stops the two quietly diverging.
 *
 * Nothing from public/config.js is copied. The PageSpeed key must never be in
 * an extension bundle, so the popup does not show Lighthouse figures at all.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const SRC  = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const APP  = path.join(ROOT, '..', 'public', 'app.js');

const check = process.argv.includes('--check');

function hash(buf){ return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16); }

function copyDir(from, to){
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)){
    const a = path.join(from, name), b = path.join(to, name);
    if (fs.statSync(a).isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

const engine = fs.readFileSync(APP);
const engineHash = hash(engine);

if (check){
  const stamp = path.join(DIST, 'lib', 'engine.hash');
  if (!fs.existsSync(stamp)){ console.error('dist is not built'); process.exit(1); }
  const builtHash = fs.readFileSync(stamp, 'utf8').trim();
  if (builtHash !== engineHash){
    console.error('FAIL  dist/lib/engine.js is stale.');
    console.error('      public/app.js is ' + engineHash + ', dist has ' + builtHash);
    console.error('      Run: node extension/build.js');
    process.exit(1);
  }
  // nothing that looks like a key may ever reach the bundle
  let leaked = [];
  (function walk(dir){
    for (const n of fs.readdirSync(dir)){
      const p = path.join(dir, n);
      if (fs.statSync(p).isDirectory()){ walk(p); continue; }
      if (!/\.(js|json|html|css)$/.test(n)) continue;
      const t = fs.readFileSync(p, 'utf8');
      if (/AIza[0-9A-Za-z_-]{10,}/.test(t)) leaked.push(p + ' (Google API key)');
      if (/PSI_KEY\s*=\s*['"][^'"]+['"]/.test(t)) leaked.push(p + ' (PSI_KEY)');
    }
  })(DIST);
  if (leaked.length){
    console.error('FAIL  a credential reached the bundle:\n      ' + leaked.join('\n      '));
    process.exit(1);
  }
  console.log('OK    engine matches public/app.js (' + engineHash + ')');
  console.log('OK    no credentials in the bundle');
  process.exit(0);
}

fs.rmSync(DIST, { recursive: true, force: true });
copyDir(SRC, DIST);
fs.mkdirSync(path.join(DIST, 'lib'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'lib', 'engine.js'),
  '/* Copied verbatim from public/app.js at build time. Do not edit here.\n' +
  '   Source hash: ' + engineHash + ' */\n' + engine);
fs.writeFileSync(path.join(DIST, 'lib', 'engine.hash'), engineHash);

const man = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
const zipName = `webauditnow-extension-v${man.version}.zip`;
const zipPath = path.join(ROOT, zipName);
fs.rmSync(zipPath, { force: true });
try {
  execFileSync('zip', ['-qr', zipPath, '.'], { cwd: DIST });
} catch {
  console.warn('warn  zip is not installed; dist/ is built but no archive was made');
}

const files = [];
(function walk(d, rel){ for (const n of fs.readdirSync(d)){
  const p = path.join(d, n), r = rel ? rel + '/' + n : n;
  if (fs.statSync(p).isDirectory()) walk(p, r); else files.push([r, fs.statSync(p).size]);
}})(DIST, '');

console.log('built  extension/dist  (' + files.length + ' files)');
files.sort().forEach(([f, s]) => console.log('       ' + f.padEnd(28) + (s/1024).toFixed(1) + ' KB'));
if (fs.existsSync(zipPath))
  console.log('packed ' + zipName + '  ' + (fs.statSync(zipPath).size/1024).toFixed(1) + ' KB');
console.log('engine public/app.js @ ' + engineHash);
