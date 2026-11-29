// inject_art.js — embed generated pixel art into joshuas-quest.html
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const html = path.join(dir, 'joshuas-quest.html');
let src = fs.readFileSync(html, 'utf8');

function collect(folder) {
  const out = {};
  for (const f of fs.readdirSync(path.join(dir, folder))) {
    if (!f.endsWith('.png')) continue;
    const name = f.slice(0, -4);
    const b64 = fs.readFileSync(path.join(dir, folder, f)).toString('base64');
    out[name] = 'data:image/png;base64,' + b64;
  }
  return out;
}
const sprites = Object.assign(collect('img/sprites'), collect('img/items'));
const bgs = collect('img/bg');

const spJson = JSON.stringify(sprites);
const bgJson = JSON.stringify(bgs);

// Idempotent: replace the whole `const NAME = ...;` line whether it still holds
// the null placeholder or a previously injected payload. Re-append the marker so
// the pipeline can be run again after regenerating art with make_art.js.
function upsert(src, name, json, marker) {
  const re = new RegExp('^const ' + name + ' = .*$', 'm');
  if (!re.test(src)) { console.error('assignment line for ' + name + ' not found'); process.exit(1); }
  const line = 'const ' + name + ' = ' + json + '; /*' + marker + '*/';
  return src.replace(re, () => line);
}
src = upsert(src, 'SPRITES', spJson, 'SPRITES_INJECT');
src = upsert(src, 'BGS', bgJson, 'BGS_INJECT');
fs.writeFileSync(html, src);
console.log('sprites injected:', Object.keys(sprites).join(', '));
console.log('bgs injected:', Object.keys(bgs).join(', '));
console.log('new size:', fs.statSync(html).size, 'B');
