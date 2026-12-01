// Execute actual checked-in component functions with a minimal hook/render harness.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'webapp/index.html'),'utf8');
const bundle=fs.readFileSync(path.join(root,'webapp/assets',html.match(/src="\/assets\/(index-[^"/]+\.js)"/)[1]),'utf8');
const extract=(a,b)=>bundle.slice(bundle.indexOf(`function ${a}(`),bundle.indexOf(`function ${b}(`));
let cursor=0,states=[],effects=[],pending=[],requests=[];
const gifts=[{id:'g2',name:'Gift 2',price_stars:200},{id:'g3',name:'Gift 3',price_stars:300},{id:'g4',name:'Gift 4',price_stars:400}];
const byId=new Map(gifts.map(g=>[g.id,g]));
const ctx={
  React:{useContext:()=>({gifts,byId}),Fragment:'fragment',createElement:(type,props,...children)=>({type,props:props||{},children})},
  CatalogContext:{},useReducedMotion:()=>false,
  useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},
  useRef(value){const i=cursor++;if(!(i in states))states[i]={current:value};return states[i];},
  useMemo(fn){cursor++;return fn();},
  useEffect(fn,deps){const i=cursor++;const old=effects[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j]))){pending.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}},
  api(url){return new Promise((resolve,reject)=>requests.push({url,resolve,reject}));},
  readUpgradeSound:()=>true,UpgradeAudio:class{preload(){} dispose(){}},document:{addEventListener(){},removeEventListener(){}},
  upgradeArcGeometry:()=>({dashArray:'',dashOffset:0}),motion:{circle:'motion.circle'},fmt:String,
  isStarPrize:()=>false,formatCompactCountdown:String,
};
for(const name of ['Gift','GiftImage','StarPrice','CurrencyIcon','Plus','ArrowRight','Button','AnimatePresence','Modal','ConfettiBurst','CheckCircle2','XCircle','CaseRoulette','CaseMultiPreview','Clock3','Zap','PrizeVisual'])ctx[name]=name;
const {UpgradeScreen,CaseDetail}=vm.runInNewContext(extract('UpgradeScreen','CrashScreen')+'\n'+extract('CaseDetail','ShopScreen')+'\n;({UpgradeScreen,CaseDetail})',ctx);
function render(){cursor=0;const tree=UpgradeScreen({inventory:[],balance:1000,initialUid:'',token:'token'});const work=pending;pending=[];work.forEach(f=>f());return tree;}
const flatten=(x)=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
const text=x=>Array.isArray(x)?x.map(text).join(''):x&&typeof x==='object'?text(x.children):typeof x==='string'||typeof x==='number'?String(x):'';
const button=(tree,label)=>flatten(tree).find(x=>x.type==='button'&&text(x)===label);
const main=tree=>flatten(tree).find(x=>x.type==='Button');
function noFlash(tree){assert(!flatten(tree).some(x=>x.type==='button'&&text(x)==='Обновить шанс'));assert(!text(tree).includes('Обновить шанс'));}
const click=(tree,label)=>{const b=button(tree,label);assert(b,label);assert(!b.props.disabled);b.props.onClick();};
const flush=()=>new Promise(r=>setImmediate(r));
(async()=>{
  let t=render();click(t,' Звёзды');t=render();click(t,'x2');t=render();noFlash(t);assert(main(t).props.disabled);assert(requests[0].url.endsWith('target_gift_id=g2'));
  // Switch before x2 responds. An old response must not enable x3 or show its chance.
  click(t,'x3');t=render();noFlash(t);assert(main(t).props.disabled);assert(requests[1].url.endsWith('target_gift_id=g3'));
  requests[0].resolve({chance_bp:5000});await flush();t=render();assert(main(t).props.disabled);noFlash(t);
  requests[1].resolve({chance_bp:3333});await flush();t=render();assert(!main(t).props.disabled);assert(text(t).includes('33,33'));noFlash(t);
  click(t,'x2');t=render();assert(main(t).props.disabled);noFlash(t);requests[2].reject(Error('network'));await flush();t=render();
  assert.equal(text(main(t)),'Повторить проверку');assert(!main(t).props.disabled);noFlash(t);
  main(t).props.onClick();t=render();assert(main(t).props.disabled);assert.notEqual(text(main(t)),'Повторить проверку');noFlash(t);assert(requests[3].url.endsWith('target_gift_id=g2'));
  requests[3].resolve({chance_bp:10000});await flush();t=render();assert(!main(t).props.disabled);assert(text(t).includes('100'));noFlash(t);
  assert(requests.every(r=>r.url.startsWith('/api/upgrades/chance?')),'preview and retry must not debit');
  for(const id of ['free-case','zimniy','vip']){
    const tree=CaseDetail({c:{id,items:[],name:'Case',price_stars:id==='free-case'?0:500,theme:'cloud'},opening:false,openCount:1,fastMode:false});
    const footer=flatten(tree).find(x=>x.props.className==='case-open-footer');
    const details=flatten(footer).filter(x=>x.type==='details');
    assert.equal(details.length,id==='free-case'?0:1);
    if(details.length){assert(!details[0].props.open);assert.equal(text(details[0].children[0]),'Условия выпадения');assert(text(details[0]).includes('Каждое 7-е'));assert(footer.children.indexOf(details[0])<footer.children.indexOf(main(footer)));}
  }
  console.log('UI fix: x2/x3 pending, stale response, server error, retry, guaranteed chance and collapsed paid-case rules passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
