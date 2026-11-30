const fs=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const vm=require('node:vm');
const bundle=fs.readFileSync(path.join(__dirname,'../webapp/assets/index-cloude20.js'),'utf8');
function extract(start,end){const i=bundle.indexOf(start),j=bundle.indexOf(end,i+1);assert.ok(i>=0&&j>i,start);return bundle.slice(i,j);}
const ctx=vm.createContext({});
vm.runInContext(extract('const isStarPrize','const starTier')+extract('const UPGRADE_ARC_START_DEGREES','function UpgradeScreen(')+'\nthis.sale=batchSaleDetails;this.stop=upgradeStopDegrees;this.start=UPGRADE_ARC_START_DEGREES;',ctx);
assert.equal(ctx.start,180);
assert.ok(bundle.includes('UPGRADE_ARC_START_DEGREES - 90'));
assert.ok(bundle.includes('upgradeStopDegrees(finalChance, success)'));
for(let bp=1;bp<=7500;bp++){
  const chance=bp/100;
  const span=chance*3.6;
  const position=(success)=>(ctx.stop(chance,success)-ctx.start+360)%360;
  assert.ok(position(true)>0&&position(true)<span);
  assert.ok(position(false)>span&&position(false)<360);
}
const catalog=new Map([['gift-a',{price_stars:500}],['gift-b',{price_stars:700}]]);
const a={gift_id:'gift-a',inventory_id:21,payout:500};
const b={gift_id:'gift-b',inventory_id:22,payout:700};
const star={gift_id:'stars-100',payout:100};
assert.equal(JSON.stringify(ctx.sale([a,b,star],catalog)),JSON.stringify({ids:[21,22],total:1200}));
assert.equal(ctx.sale([star],catalog),null);
assert.equal(ctx.sale([a,a],catalog),null);
assert.equal(ctx.sale([a,{gift_id:'gift-b'}],catalog),null);
assert.equal(ctx.sale([a,{...b,payout:0}],catalog),null);
assert.equal(ctx.sale([a,{gift_id:'gift-a',inventory_id:23}],catalog).total,1000);
console.log('Batch sale totals and wheel geometry: passed (7500 displayed chances).');
