const fs=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const vm=require('node:vm');
const bundle=fs.readFileSync(path.join(__dirname,'../webapp/assets/index-cloude202.js'),'utf8');
function extract(start,end){const i=bundle.indexOf(start),j=bundle.indexOf(end,i+1);assert.ok(i>=0&&j>i,start);return bundle.slice(i,j);}
const ctx=vm.createContext({});
vm.runInContext(extract('const isStarPrize','const starTier')+extract('const UPGRADE_ARC_CENTER_DEGREES','function UpgradeScreen(')+'\nthis.sale=batchSaleDetails;this.stop=upgradeStopDegrees;this.geometry=upgradeArcGeometry;this.center=UPGRADE_ARC_CENTER_DEGREES;this.radius=UPGRADE_RING_RADIUS;',ctx);
assert.equal(ctx.center,180);
assert.ok(bundle.includes('UPGRADE_ARC_CENTER_DEGREES - 90'));
assert.ok(bundle.includes('strokeDasharray: greenArc.dashArray'));
assert.ok(bundle.includes('strokeDashoffset: greenArc.dashOffset'));
assert.ok(bundle.includes('upgradeStopDegrees(finalChance, success)'));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const circumference=2*Math.PI*ctx.radius;
for(let bp=0;bp<=7500;bp++){
  const chance=bp/100;
  const arc=ctx.geometry(chance);
  const span=chance*3.6;
  const [dash,gap]=arc.dashArray.split(' ').map(Number);
  near(dash+gap,circumference);
  near(dash/circumference*360,span);
  // SVG path begins at bottom after rotation. Positive dashoffset moves the dash backward.
  const visualStart=180-arc.dashOffset/circumference*360;
  const visualEnd=visualStart+dash/circumference*360;
  near(visualStart,arc.start);
  near(180-visualStart,visualEnd-180);
  near(visualEnd-visualStart,span);
  if(bp>0){
    const position=(success)=>(ctx.stop(chance,success)-arc.start+360)%360;
    assert.ok(position(true)>0&&position(true)<span);
    assert.ok(position(false)>span&&position(false)<360);
  }
}
near(ctx.geometry(25).start,135);
near(ctx.geometry(50).start,90);
near(ctx.geometry(74.17).start,46.494);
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
