// Exercise the active sample-based engine and its exact MP3 assets without a browser.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'webapp/index.html'),'utf8');
const name=html.match(/src="\/assets\/(index-[^"/]+\.js)"/)[1];
assert.equal(name,'index-v15-pity7-upgrade-clean-audio.js');
const bundle=fs.readFileSync(path.join(root,'webapp/assets',name),'utf8');
const a=bundle.indexOf('const UPGRADE_SOUND_KEY'),b=bundle.indexOf('// Angle zero is 12',a);
assert(a>=0&&b>a);
const assets={};
for(const [kind,file,duration] of [['spin','01_spin_clean.mp3',3.84],['win','02_win_clean.mp3',1.097143],['loss','03_loss_clean.mp3',.966531]]){
  const url='/assets/upgrade-audio/'+file;
  const bytes=fs.readFileSync(path.join(root,'webapp',url));
  assert(bytes.length>1000);
  assert(bytes.equals(fs.readFileSync(path.join(root,'frontend/public',url))));
  assets[url]={kind,bytes,duration};
}
const voices=[],fetched=[],contexts=[];
let delayFetch=null,failFetch=false,clock=0;
class FakeAudio {
  constructor(){this.state='suspended';this.currentTime=1;this.destination={};this.resumes=0;contexts.push(this);}
  resume(){this.resumes++;this.state='running';return Promise.resolve();}
  close(){this.state='closed';return Promise.resolve();}
  decodeAudioData(data){const bytes=Buffer.from(data);const item=Object.values(assets).find(a=>a.bytes.equals(bytes));assert(item,'must decode exact approved samples');return Promise.resolve({kind:item.kind,duration:item.duration});}
  createBufferSource(){const v={playbackRate:{value:1},starts:[],stops:0,connected:false,onended:null,connect(){this.connected=true;},disconnect(){this.connected=false;},start(...args){this.starts.push(args);},stop(){this.stops++;}};voices.push(v);return v;}
}
const document={hidden:false};const store={value:null,getItem(){return this.value;}};
const ctx={window:{AudioContext:FakeAudio},document,localStorage:store,performance:{now:()=>clock},fetch:async url=>{
  fetched.push(url);if(delayFetch)await delayFetch;
  const item=assets[url];assert(item);
  return {ok:!failFetch,arrayBuffer:async()=>Uint8Array.from(item.bytes).buffer};
}};
const {UpgradeAudio,readUpgradeSound}=vm.runInNewContext(bundle.slice(a,b)+'\n;({UpgradeAudio,readUpgradeSound})',ctx);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function main(){
  assert.equal(readUpgradeSound(),true);store.value='off';assert.equal(readUpgradeSound(),false);store.value='on';assert.equal(readUpgradeSound(),true);
  const audio=new UpgradeAudio(true);
  audio.preload();await flush();assert.equal(fetched.length,3);assert.equal(contexts.length,0);
  audio.spin(0,4200);audio.finish('win');assert.equal(voices.length,0);
  audio.unlock();audio.unlock();await flush();assert.equal(contexts.length,1);assert.equal(contexts[0].resumes,1);assert.equal(fetched.length,3);
  audio.spin(0,4200);audio.spin(.5,4200);assert.equal(voices.length,1);
  const spin=voices.at(-1);assert.equal(spin.buffer.kind,'spin');assert.equal(spin.loop,false);assert.equal(spin.playbackRate.value,3.84/4.2);assert.equal(spin.starts[0][1],0);
  audio.finish('win');assert.equal(spin.stops,1);assert.equal(spin.connected,false);
  assert.equal(voices.at(-1).buffer.kind,'win');assert.equal(voices.at(-1).playbackRate.value,1);
  const win=voices.at(-1);audio.spin(.25,4200);assert.equal(win.connected,false);assert.equal(voices.at(-1).starts[0][1],3.84*.25);
  const lateSpin=voices.at(-1);lateSpin.onended();audio.spin(.9,4200);assert.equal(voices.at(-1),lateSpin);
  audio.finish('loss');assert.equal(voices.at(-1).buffer.kind,'loss');assert.equal(voices.at(-1).playbackRate.value,1);
  audio.setEnabled(false);assert(voices.every(v=>!v.connected));let n=voices.length;
  audio.spin(0,4200);audio.finish('win');audio.unlock();assert.equal(voices.length,n);
  audio.setEnabled(true);document.hidden=true;audio.spin(0,4200);audio.finish('loss');assert.equal(voices.length,n);
  document.hidden=false;audio.spin(.3,4200);assert.equal(voices.length,n+1);audio.dispose();assert(voices.every(v=>!v.connected));assert.equal(contexts[0].state,'closed');
  audio.spin(.5,4200);audio.finish('loss');assert.equal(voices.length,n+1);
  // Decoding may finish after a rapid result; never play a canceled or stale result.
  let resolveFetch;delayFetch=new Promise(r=>resolveFetch=r);
  const delayed=new UpgradeAudio(true);delayed.unlock();delayed.finish('win');delayed.setEnabled(false);n=voices.length;resolveFetch();await flush();assert.equal(voices.length,n);
  delayed.setEnabled(true);delayed.spin(.4,4200);assert.equal(voices.at(-1).starts[0][1],3.84*.4);delayed.dispose();
  delayFetch=null;failFetch=true;const broken=new UpgradeAudio(true);broken.unlock();await flush();n=voices.length;broken.spin(0,4200);broken.finish('loss');await flush();assert.equal(voices.length,n);broken.dispose();
  failFetch=false;ctx.window={};const unsupported=new UpgradeAudio(true);unsupported.unlock();unsupported.spin(0,4200);unsupported.finish('win');unsupported.dispose();
  // Integration: actual result selects audio; cases remain silent, server logic unchanged.
  const caseStart=bundle.indexOf('function CaseRoulette('),caseEnd=bundle.indexOf('function CaseMultiPreview(',caseStart);assert(caseStart>=0&&caseEnd>caseStart);assert(!/\baudio\b/.test(bundle.slice(caseStart,caseEnd)));
  const up=bundle.slice(bundle.indexOf('function UpgradeScreen('),bundle.indexOf('function CrashScreen('));
  assert.match(up,/audio\.preload\(\)/);assert.match(up,/audio\.stop\(\);\s*audio\.unlock\(\);[\s\S]*?await api\("\/api\/upgrades"/);assert.match(up,/audio\.spin\(t, duration\)/);assert.match(up,/audio\.finish\(success \? "win" : "loss"\)/);assert.match(up,/document\.removeEventListener\("visibilitychange", onVisibility\); audio\.dispose\(\)/);assert.match(up,/audio\.stop\(\);\s*resetSelection\(\);\s*onToast/);assert.match(up,/const clearResult = \(\) => \{\s*audio\.stop\(\)/);
  assert(!/audio\.play\(/.test(up));assert(!/createOscillator|createBiquadFilter|Math\.random/.test(bundle.slice(a,b)));
  console.log('Approved MP3 audio: exact files, preloading, playback timing, result selection, mute, cleanup, stale result and missing audio fallbacks passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
