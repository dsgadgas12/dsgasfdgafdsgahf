const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const bundle = fs.readFileSync(path.join(__dirname, '../webapp/assets/index-cloude203.js'), 'utf8');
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
// UI regression: one top, no live-ranking tab, no repeated explanation,
// and an open simulated profile follows the current hour rather than its old snapshot.
let fakeNow=epoch+12*3600000;
const stub=()=>null;
Object.assign(ctx,{
  React:{useState:v=>[typeof v==='function'?v():v,stub],useMemo:f=>f(),useEffect:stub,createElement:(type,props,...children)=>({type:typeof type==='string'?type:'component',props:props||{},children}),Fragment:'fragment'},
  Date:{now:()=>fakeNow},fmt:String,heroGifts:[],bonusGifts:[],topGifts:[],SeasonClock:stub,CurrencyIcon:stub,GiftImage:stub,StarPrice:stub,PlayerStatsRows:stub,motion:{button:'button'},
  usePlayerStats:(token,id,enabled)=>{assert.equal(enabled,false);return {stats:null,failed:false};}
});
const uiStart=bundle.indexOf('function useLeaderboardHour()');
const uiEnd=bundle.indexOf('function ProfileScreen(',uiStart);
assert.ok(uiStart>=0&&uiEnd>uiStart);
vm.runInContext(bundle.slice(uiStart,uiEnd)+'\nthis.LeadersScreen=LeadersScreen;this.LeaderStatsSheet=LeaderStatsSheet;',ctx);
const elements=(v)=>Array.isArray(v)?v.flatMap(elements):v&&typeof v==='object'?[v,...elements(v.children)]:[];
const content=(v)=>Array.isArray(v)?v.map(content).join(''):v&&typeof v==='object'?content(v.children):typeof v==='string'||typeof v==='number'?String(v):'';
const screen=ctx.LeadersScreen({token:'test',photoUrl:'',onSelect:stub});
assert.equal(elements(screen).filter(x=>x.props.className==='leader-row season-row').length,100);
assert.equal(elements(screen).filter(x=>x.props.className==='leader-mode-toggle').length,0);
assert.equal(elements(screen).filter(x=>x.props.className==='leaderboard-data-note').length,0);
assert.ok(content(screen).includes('симуляция'));
const old=demo(0)[0];
const detail=ctx.LeaderStatsSheet({row:old,rank:1,token:'test',onClose:stub});
let expected=demo(12).find(row=>row.key===old.key);
assert.ok(content(detail).includes(String(expected.total)));
assert.ok(!content(detail).includes('не реальные расходы'));
fakeNow=epoch+13*3600000;
const later=ctx.LeaderStatsSheet({row:old,rank:1,token:'test',onClose:stub});
expected=demo(13).find(row=>row.key===old.key);
assert.ok(content(later).includes(String(expected.total)));
console.log('Single leaderboard UI and live profile refresh: passed.');
