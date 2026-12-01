// Exercise the exact sound functions in the checked-in served bundle, without a browser.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'webapp/index.html'),'utf8');
const name=html.match(/src="\/assets\/(index-[^"/]+\.js)"/)[1];
const bundle=fs.readFileSync(path.join(root,'webapp/assets',name),'utf8');
assert.equal(name,'index-v15-pity7-roulette-result-sound.js');
const a=bundle.indexOf('const CASE_SOUND_KEY'),b=bundle.indexOf('function CaseRoulette(',a);
assert(a>=0&&b>a);
let lastContext,created=0,closed=0,resumes=0;
const oscillators=[],loops=[],gains=[],filters=[];
const param=()=>({value:0,events:[],setValueAtTime(v,t){this.events.push(['set',v,t]);},linearRampToValueAtTime(v,t){this.events.push(['linear',v,t]);},exponentialRampToValueAtTime(v,t){this.events.push(['exp',v,t]);},setTargetAtTime(v,t,k){this.events.push(['target',v,t,k]);}});
const node=()=>({connected:false,connect(){this.connected=true;},disconnect(){this.connected=false;}});
const voice=()=>({...node(),startTimes:[],stopTimes:[],onended:null,start(t){this.startTimes.push(t);},stop(t){this.stopTimes.push(t);}});
class FakeAudio {
  constructor(){lastContext=this;created++;this.currentTime=1;this.state='suspended';this.destination={};this.sampleRate=16000;}
  resume(){resumes++;this.state='running';return Promise.resolve();}
  close(){closed++;this.state='closed';return Promise.resolve();}
  createOscillator(){const o={...voice(),frequency:param()};oscillators.push(o);return o;}
  createGain(){const g={...node(),gain:param()};gains.push(g);return g;}
  createBuffer(ch,length,rate){const data=new Float32Array(length);return {getChannelData(){return data;}};}
  createBufferSource(){const s=voice();loops.push(s);return s;}
  createBiquadFilter(){const f={...node(),frequency:param(),Q:param()};filters.push(f);return f;}
}
const document={hidden:false};const store={value:null,getItem(){return this.value;}};
const ctx={window:{AudioContext:FakeAudio},document,localStorage:store,isStarPrize:p=>p.gift_id.startsWith('stars-'),starPrizeAmount:p=>Number(p.gift_id.split('-')[1])};
const {CaseReelAudio,readCaseSound,caseResultSound,caseReelTile}=vm.runInNewContext(bundle.slice(a,b)+'\n;({CaseReelAudio,readCaseSound,caseResultSound,caseReelTile})',ctx);
assert.equal(readCaseSound(),true);store.value='off';assert.equal(readCaseSound(),false);
const byId=new Map([['gift-low',{price_stars:200}],['gift-high',{price_stars:800}],['gift-even',{price_stars:500}]]);
const gift=gift_id=>({gift_id});const c={price_stars:500};
assert.equal(caseResultSound(c,[gift('gift-low')],byId),'loss');
assert.equal(caseResultSound(c,[gift('gift-high')],byId),'win');
assert.equal(caseResultSound(c,[gift('gift-even')],byId),'even');
assert.equal(caseResultSound(c,[gift('gift-high'),gift('gift-low')],byId),'even');
assert.equal(caseResultSound(c,[gift('gift-high'),gift('stars-100')],byId),'loss');
assert.equal(caseResultSound(c,[gift('gift-high'),gift('stars-300')],byId),'win');
assert.equal(caseResultSound(c,[gift('unknown')],byId),'even');
assert.equal(caseResultSound({price_stars:0},[gift('stars-2')],byId),'win');
assert.equal(caseResultSound(c,[],byId),'even');
for(let i=0;i<=35;i++)assert.equal(caseReelTile(-62*i,62,35),i);
const audio=new CaseReelAudio(true);
audio.spin(0);audio.play();audio.finish('win');assert.equal(created,0);assert.equal(loops.length,0);assert.equal(oscillators.length,0);
audio.unlock();audio.unlock();assert.equal(created,1);assert.equal(resumes,1);
audio.spin(0);assert.equal(loops.length,1);assert.equal(loops[0].loop,true);assert.equal(loops[0].connected,true);assert.equal(loops[0].startTimes.length,1);
const samples=loops[0].buffer.getChannelData(0);assert.equal(samples[0],0);assert.equal(Math.abs(samples[samples.length-1]),0);assert(samples.some(x=>Math.abs(x)>.1));
assert.equal(filters[0].frequency.events[0][1],1220);lastContext.currentTime+=.05;audio.spin(.9);
assert.equal(loops.length,1);assert(filters[0].frequency.events.at(-1)[1]<300);
audio.play();const tick=oscillators[0];audio.play();assert.equal(oscillators.length,1);
lastContext.currentTime+=.07;audio.play();assert.equal(oscillators.length,2);assert.equal(tick.connected,false);assert.equal(loops[0].connected,true);
let offset=oscillators.length;const finishTime=lastContext.currentTime;audio.finish('win');assert.equal(loops[0].connected,false);assert.equal(loops[0].stopTimes.length,1);
let notes=oscillators.slice(offset);assert.equal(notes.length,5);assert.deepEqual(notes.map(n=>n.frequency.events[0][1]),[523.25,659.25,783.99,1046.5,523.25]);
assert(notes.every(n=>n.stopTimes[0]-finishTime<.65));
const winNotes=notes;offset=oscillators.length;lastContext.currentTime+=1;audio.spin(0);audio.finish('loss');notes=oscillators.slice(offset);
assert.deepEqual(notes.map(n=>n.frequency.events[0][1]),[329.63,261.63,220]);assert(winNotes.every(n=>!n.connected));
assert(notes.every(n=>n.stopTimes[0]-lastContext.currentTime<.65));
offset=oscillators.length;audio.finish('even');assert.deepEqual(oscillators.slice(offset).map(n=>n.frequency.events[0][1]),[440,440]);
// Muting also cancels future scheduled notes. Re-enable resumes the one sound stream.
audio.setEnabled(false);assert(oscillators.every(n=>!n.connected));assert(loops.every(n=>!n.connected));
const before=oscillators.length,loopCount=loops.length;
audio.spin(.3);audio.play();audio.finish('win');audio.unlock();assert.equal(oscillators.length,before);assert.equal(loops.length,loopCount);
audio.setEnabled(true);document.hidden=true;audio.spin(0);audio.play();audio.finish('win');assert.equal(loops.length,loopCount);assert.equal(oscillators.length,before);
document.hidden=false;audio.spin(.4);assert.equal(loops.length,loopCount+1);audio.dispose();assert.equal(closed,1);assert(loops.every(n=>!n.connected));
audio.spin(.5);audio.finish('loss');assert.equal(oscillators.length,before);
ctx.window={};const unsupported=new CaseReelAudio(true);unsupported.unlock();unsupported.spin(0);unsupported.finish('win');unsupported.dispose();
ctx.window={AudioContext:class{constructor(){throw Error('blocked');}}};unsupported.unlock();unsupported.play();unsupported.spin(0);unsupported.finish('loss');
assert.match(bundle,/onClick: \(\) => \{ audio\.unlock\(\); onOpen\(/);
assert.match(bundle,/if \(lane !== 0 \|\| completedLanes\.current\.has\(0\)\)/);
assert.match(bundle,/audio\.spin\(-values\.x \/ \(stride \* stopIndex\)\)/);
assert.match(bundle,/completedLanes\.current\.size === tracks\.length[\s\S]{0,120}audio\.finish\(caseResultSound\(c, selected, byId\)\)/);
assert.match(bundle,/document\.removeEventListener\("visibilitychange", onVisibility\); audio\.dispose\(\)/);
console.log('Result sound: actual batch value, continuous one-stream rolling sound, separate melodies, mute, hidden, dispose, fallback and bundle integration passed.');
