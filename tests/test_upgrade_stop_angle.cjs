// Test the actual functions used in the source and the checked-in webapp bundle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const files = [
  'frontend/src/App.tsx',
  'webapp/assets/'+fs.readFileSync(path.join(root,'webapp/index.html'),'utf8').match(/src="\/assets\/(index-[^"/]+\.js)"/)[1]
];
const norm = x => ((x % 360) + 360) % 360;
for (const file of files) {
  const text = fs.readFileSync(path.join(root,file), 'utf8');
  const start = text.indexOf('function upgradeArcGeometry(');
  const end = text.indexOf('function UpgradeScreen(',start);
  assert(start >= 0 && end > start);
  assert(/upgradeStopDegrees\(finalChance,\s*result\.roll\)/.test(text));
  const functions = text.slice(start,end).replace(/:number\b/g,'');
  const {upgradeArcGeometry:geometry,upgradeStopDegrees:stop} = vm.runInNewContext(functions+'\n;({upgradeArcGeometry,upgradeStopDegrees})');
  let count = 0;
  function check(bp,roll) {
    const chance=bp/100;
    const arc=geometry(chance);
    const angle=stop(chance,roll);
    assert(angle >= 0 && angle < 360);
    const position=norm(angle-arc.start);
    assert.equal(position<arc.span,roll<bp,`wrong sector: ${bp}, ${roll}`);
    assert(Math.abs(position-(roll+.5)*.036)<1e-9);
    // The existing multi-turn animation must end at the chosen angle.
    const from=1234.567;
    const end=from+360*6+norm(angle-from%360);
    assert(Math.min(norm(end-angle),norm(angle-end))<1e-8);
    count++;
  }
  // Every possible chance, including extreme values and the guaranteed retry.
  for(let bp=0;bp<=10000;bp++){
    for(const roll of new Set([0,9999,Math.max(0,bp-1),Math.min(9999,bp),Math.floor(bp/2),Math.min(9999,Math.floor((10000+bp)/2))]))check(bp,roll);
  }
  // For representative chances, cover every draw, not just midpoint stops.
  for(const bp of [0,1,100,2500,5000,7417,7500,9999,10000]){
    const angles=new Set();
    for(let roll=0;roll<10000;roll++){
      check(bp,roll);
      angles.add(stop(bp/100,roll).toFixed(8));
    }
    assert.equal(angles.size,10000);
  }
  console.log(`${file}: ${count} angle checks passed`);
}
