// Offline verification of the exact audio implementation in the served bundle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname,'..');
const bundle = fs.readFileSync(path.join(root,'webapp/assets/index-v15-pity7-roulette-sound.js'),'utf8');
const start = bundle.indexOf('const CASE_SOUND_KEY=');
const a=start>=0?start:bundle.indexOf('const CASE_SOUND_KEY =');
const b=bundle.indexOf('function CaseRoulette(',a);
assert(a>=0&&b>a);
const helper=bundle.slice(a,b);
let created=0,starts=0,resumes=0,stops=0,closed=0,lastContext;
const voices=[];
const param=()=>({events:[],setValueAtTime(v,t){this.events.push([v,t]);},linearRampToValueAtTime(v,t){this.events.push([v,t]);},exponentialRampToValueAtTime(v,t){this.events.push([v,t]);}});
class FakeAudio {
  constructor(){created++;lastContext=this;this.currentTime=1;this.state='suspended';this.destination={};}
  resume(){resumes++;this.state='running';return Promise.resolve();}
  close(){closed++;this.state='closed';return Promise.resolve();}
  createOscillator(){const v={frequency:param(),connect(){},disconnect(){},start(){starts++;},stop(){stops++;}};voices.push(v);return v;}
  createGain(){return {gain:param(),connect(){},disconnect(){}};}
}
const document={hidden:false};
const store={value:null,getItem(){return this.value;}};
const ctx={window:{AudioContext:FakeAudio},document,localStorage:store};
const {CaseReelAudio,readCaseSound,caseReelTile}=vm.runInNewContext(helper+'\n;({CaseReelAudio,readCaseSound,caseReelTile})',ctx);
assert.equal(readCaseSound(),true);store.value='off';assert.equal(readCaseSound(),false);
store.value='on';assert.equal(readCaseSound(),true);store.getItem=()=>{throw Error('storage denied')};assert.equal(readCaseSound(),true);
for(let i=0;i<=35;i++){assert.equal(caseReelTile(-62*i,62,35),i);if(i<35){assert.equal(caseReelTile(-62*i-30,62,35),i);assert.equal(caseReelTile(-62*i-32,62,35),i+1);}}
assert.equal(caseReelTile('bad',62,35),0);assert.equal(caseReelTile(NaN,62,35),0);assert.equal(caseReelTile(10,62,35),0);assert.equal(caseReelTile(-9999,62,35),35);
const audio=new CaseReelAudio(true);
audio.play();assert.equal(created,0);assert.equal(starts,0);
audio.unlock();audio.unlock();assert.equal(created,1);assert.equal(resumes,1);
audio.play();assert.equal(starts,1);assert.equal(voices[0].frequency.events[0][0],820);
lastContext.currentTime+=.02;audio.play();assert.equal(starts,1);
lastContext.currentTime+=.05;audio.play();assert.equal(starts,2);
// Finish sound is independent of the last tick and outcome.
audio.play(true);assert.equal(starts,3);assert.equal(voices[2].frequency.events[0][0],520);
audio.setEnabled(false);const stopped=stops;audio.play();audio.play(true);audio.unlock();assert.equal(starts,3);assert.equal(stops,stopped);
audio.setEnabled(true);document.hidden=true;lastContext.currentTime+=1;audio.play();audio.play(true);assert.equal(starts,3);
document.hidden=false;audio.play();assert.equal(starts,4);
audio.dispose();assert.equal(closed,1);audio.play(true);assert.equal(starts,4);
audio.unlock();assert.equal(created,2);audio.play();assert.equal(starts,5);audio.dispose();assert.equal(closed,2);
// Unavailable Web Audio or a failed constructor must be harmless.
ctx.window={};const unsupported=new CaseReelAudio(true);unsupported.unlock();unsupported.play(true);unsupported.dispose();
ctx.window={AudioContext:class{constructor(){throw Error('blocked');}}};unsupported.unlock();unsupported.play();
// Audio initialization precedes the existing opening callback. Only lane zero ticks.
assert.match(bundle,/onClick: \(\) => \{ audio\.unlock\(\); onOpen\(/);
assert.match(bundle,/if \(lane !== 0 \|\| completedLanes\.current\.has\(0\)\)/);
assert.match(bundle,/completedLanes\.current\.size === tracks\.length[\s\S]{0,120}audio\.play\(true\)/);
assert.match(bundle,/audio: audio/);
assert.match(bundle,/document\.addEventListener\("visibilitychange", onVisibility\)/);
assert.match(bundle,/document\.removeEventListener\("visibilitychange", onVisibility\); audio\.dispose\(\)/);
console.log('Case reel audio: tile boundaries, rate limit, one voice, mute, visibility, finish, disposal and unavailable-audio fallback passed.');
