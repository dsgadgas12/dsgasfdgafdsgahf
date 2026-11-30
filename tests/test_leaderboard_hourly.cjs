const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const bundle = fs.readFileSync(path.join(__dirname, '../webapp/assets/index-cloude202.js'), 'utf8');
const dataStart=bundle.indexOf('const seasonNames = ');
const dataEnd=bundle.indexOf('const topGifts = ', dataStart);
const rulesStart=bundle.indexOf('const LEADER_HOUR_MS = ');
const rulesEnd=bundle.indexOf('function isProfileRating(', rulesStart);
assert.ok(dataStart>=0 && dataEnd>dataStart && rulesStart>=0 && rulesEnd>rulesStart);
const ctx=vm.createContext({});
vm.runInContext(bundle.slice(dataStart,dataEnd)+bundle.slice(rulesStart,rulesEnd)+ '\nthis.demoLeaderRows=demoLeaderRows;this.realLeaderRows=realLeaderRows;this.demoHour=demoHour;',ctx);
const demo=ctx.demoLeaderRows;
const epoch=Date.UTC(2026,10,23);
assert.equal(ctx.demoHour(epoch),0);
assert.equal(ctx.demoHour(epoch+3599999),0);
assert.equal(ctx.demoHour(epoch+3600000),1);
assert.equal(ctx.demoHour(epoch+336*3600000),0);
let previous=demo(0),reorders=0;
assert.equal(previous.length,100);
assert.equal(previous[0].total,300000);
assert.equal(previous[99].total,39234);
for(let hour=1;hour<336;hour++){
  const next=demo(hour);
  assert.equal(next.length,100);
  assert.equal(JSON.stringify(next),JSON.stringify(demo(hour)));
  const before=new Map(previous.map(row=>[row.key,row.total]));
  for(const row of next){
    const delta=row.total-before.get(row.key);
    assert.ok(delta>=0&&delta<=1000);
    assert.equal(row.tgId,null);
  }
  if(next.some((row,i)=>row.key!==previous[i].key))reorders++;
  previous=next;
}
assert.ok(reorders>200);
const actual=[{tg_id:10,name:'A',photo_url:null,spent_stars:120,best_nft:null},{tg_id:5,name:'B',photo_url:null,spent_stars:120,best_nft:null},{tg_id:9,name:'C',photo_url:null,spent_stars:999,best_nft:null}];
const actualBefore=JSON.stringify(actual);
const real=ctx.realLeaderRows(actual);
assert.equal(JSON.stringify(real.map(row=>row.tgId)),JSON.stringify([9,5,10]));
assert.ok(real.every(row=>row.seedIndex===null));
assert.equal(JSON.stringify(actual),actualBefore);
console.log('Leaderboard tests passed:',reorders,'hourly rank changes / 335, real ranking independent.');
