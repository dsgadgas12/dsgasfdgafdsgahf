import { seasonNames, seasonCatalog, topGifts, heroGifts, bonusGifts } from "./data/season";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from "framer-motion";
import {
  ArrowLeft, ArrowRight, BadgeCheck, Bomb, Check, ChevronRight, CircleHelp,
  Coins, Crown, Gamepad2, Gift, Grid3X3, LockKeyhole, Minus, Plus,
  Search, Settings, Shield, ShoppingBag, Sparkles, Star, Trophy, UserCircle,
  Wallet, X, Zap, Snowflake, Flame, Sun, Cloud, Copy, Package, RotateCcw,
  TrendingUp, Headphones, BookOpen, Globe, Ticket, Clock3, Plane,
  CheckCircle2, XCircle, CalendarDays, ArrowDownToLine, CircleDollarSign, Mail, Bot, ArrowUpRight, ArrowDownUp
} from "lucide-react";
import { api, setAuthToken, accountSnapshot } from "./api";


type GiftItem = {
  id: string; name: string; price_stars: number;
  image: string | null; rarity: string; image_status: string;
};
type CasePrize = { gift_id: string; weight_bp: number; inventory_id?: number };
type CaseItem = {
  id: string; name: string; price_stars: number; category: "stars"|"nft";
  theme: string; description: string; banner?: string; items: CasePrize[];
};
type WithdrawalRequest = {
  id:number; asset_type:"stars"|"gift"; amount:number|null; gift_id:string|null;
  gift_name?:string; gift_count?:number; status:string; submitted_at:string; destination:string;
};
type CrashPlayer = {
  tg_id:number; amount:number; status:"pending"|"cashed"|"lost";
  cashout_multiplier:number|null; payout:number; display_name:string; photo_url:string|null;
};
type CrashState = {
  round_id:number; phase:"betting"|"running"|"crashed"; countdown:number;
  betting_elapsed:number; crash_elapsed:number;
  multiplier:number; crash_at:number|null; balance:number;
  my_bet:any|null; players:CrashPlayer[];
};
type OwnedGift = { uid: string; giftId: string; acquiredAt: number };
type Page = "games"|"leaders"|"shop"|"profile"|"cases"|"case-detail"|"free-case"|"upgrade"|"slots"|"crash"|"mines"|"admin";
type PaymentMethod = "gram"|"stars"|"gift";
const UI_BUILD = "20261201-deploy-15-pity7-roulette-result-sound";
const NAV_PAGES: Page[] = ["games","leaders","shop","profile","cases"];
// Store only navigation preferences, never balances, inventory, credentials or payment results.
function readUiSession():{page:Page;method:PaymentMethod;topup:boolean} {
  const fallback={page:"games" as Page,method:"stars" as PaymentMethod,topup:false};
  try {
    const id=window.Telegram?.WebApp?.initDataUnsafe?.user?.id;
    if(!id)return fallback;
    const saved=JSON.parse(sessionStorage.getItem(`cg_ui_v7_${id}`)||"null");
    if(!saved)return fallback;
    const page:Page=NAV_PAGES.includes(saved.page)?saved.page:"games";
    const method:PaymentMethod=["gram","stars","gift"].includes(saved.method)?saved.method:"stars";
    return {page,method,topup:saved.topup===true};
  }catch{return fallback;}
}
function saveUiSession(page:Page,method:PaymentMethod,topup:boolean){
  try{
    const id=window.Telegram?.WebApp?.initDataUnsafe?.user?.id;
    if(id)sessionStorage.setItem(`cg_ui_v7_${id}`,JSON.stringify({page:NAV_PAGES.includes(page)?page:"games",method,topup:topup&&NAV_PAGES.includes(page)}));
  }catch{}
}
let modalScrollLocks=0;
let modalBodyOverflow="",modalHtmlOverflow="";
function lockModalScroll(){
  if(modalScrollLocks++===0){modalBodyOverflow=document.body.style.overflow;modalHtmlOverflow=document.documentElement.style.overflow;document.body.style.overflow="hidden";document.documentElement.style.overflow="hidden";}
  return ()=>{if(--modalScrollLocks===0){document.body.style.overflow=modalBodyOverflow;document.documentElement.style.overflow=modalHtmlOverflow;}};
}

type Catalog = { gifts: GiftItem[]; cases: CaseItem[]; byId: Map<string, GiftItem> };
const emptyCatalog: Catalog = { gifts: [], cases: [], byId: new Map() };
const CatalogContext = React.createContext<Catalog>(emptyCatalog);
const fmt = (n:number) => Math.round(n).toLocaleString("ru-RU");
const imageSrc = (g:GiftItem) => g.image ? `/${g.image}` : "";
const rarityClass = (r:string) => ({
  "Обычный":"common","Необычный":"uncommon","Редкий":"rare",
  "Эпический":"epic","Легендарный":"legendary","Мифический":"mythic"
}[r] || "common");
const isStarPrize=(p:CasePrize)=>p.gift_id.startsWith("stars-");
const starPrizeAmount=(p:CasePrize)=>isStarPrize(p)?Number(p.gift_id.split("-")[1]):0;
const starTier=(n:number)=>n<=80?"star-grey":n<=300?"star-blue":n<=999?"star-pink":"star-red";
const prizeName=(p:CasePrize, byId:Map<string,GiftItem>)=>isStarPrize(p)?`${fmt(starPrizeAmount(p))} ⭐`:byId.get(p.gift_id)?.name||"Подарок";
const prettyDate=(value:string)=>new Date(value).toLocaleString("ru-RU",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
const formatCompactCountdown=(milliseconds:number)=>{
  const total=Math.max(0,Math.ceil(milliseconds/1000));
  return [Math.floor(total/3600),Math.floor(total/60)%60,total%60]
    .map(unit=>String(unit).padStart(2,"0")).join(":");
};
const tap = () => window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("light");
const tgUser = () => window.Telegram?.WebApp?.initDataUnsafe?.user;
const openTelegramUrl=(url:string)=>{
  const webApp=window.Telegram?.WebApp;
  if(webApp?.openTelegramLink)webApp.openTelegramLink(url);
  else window.open(url,"_blank","noopener,noreferrer");
};
const openExternalUrl=(url:string)=>{
  const webApp=window.Telegram?.WebApp;
  if(webApp?.openLink)webApp.openLink(url);
  else window.open(url,"_blank","noopener,noreferrer");
};
type DepositHistory = {tx_hash:string;amount_nano:string;stars:number;status:string;tx_time:number};
type DepositInfo = {wallet_address:string;memo:string;stars_per_gram:number|null;enabled:boolean;ready:boolean;status?:string;asset:string;history:DepositHistory[]};
type DepositEvent = {id:number;type:string;amount:number;created_at:string};
type Notice = {id:number;title:string;detail:string;kind:"success"|"error"|"info"|"payment"|"gift"};
function AnimatedBalance({value}:{value:number}) {
  const reduced=useReducedMotion();
  const [shown,setShown]=useState(value);
  const current=useRef(value);
  useEffect(()=>{
    const from=current.current;
    if(reduced||from===value){current.current=value;setShown(value);return;}
    let frame=0;const start=performance.now();
    const tick=(time:number)=>{const t=Math.min(1,(time-start)/420);const next=Math.round(from+(value-from)*(1-Math.pow(1-t,3)));current.current=next;setShown(next);if(t<1)frame=requestAnimationFrame(tick);};
    frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
  },[value,reduced]);
  return <span aria-hidden="true" className="balance-number">{fmt(shown)}</span>;
}
function NoticeView({notice,onClose}:{notice:Notice;onClose:()=>void}) {
  const reduced=useReducedMotion();
  const Symbol=notice.kind==="error"?XCircle:notice.kind==="info"?CircleHelp:notice.kind==="gift"?Gift:Check;
  return <motion.div className={`action-notice notice-${notice.kind}`} role={notice.kind==="error"?"alert":"status"} aria-live={notice.kind==="error"?"assertive":"polite"} initial={{opacity:0,y:reduced?0:-16,scale:reduced?1:.96}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:reduced?0:-8,scale:reduced?1:.98}} transition={{type:"spring",stiffness:420,damping:37}}>
    <span className="notice-symbol">{notice.kind==="payment"?<CurrencyIcon/>:<Symbol size={20} strokeWidth={2.2}/>}</span><span className="notice-copy"><b>{notice.title}</b>{notice.detail&&<small>{notice.detail}</small>}</span><button aria-label="Закрыть уведомление" onClick={onClose}><X size={16}/></button>
  </motion.div>;
}
function nativeAmountNano(value:string):bigint|null {
  const match=value.trim().replace(",",".").match(/^(\d{1,8})(?:\.(\d{1,9}))?$/);
  if(!match)return null;
  const nano=BigInt(match[1])*1000000000n+BigInt((match[2]||"").padEnd(9,"0"));
  return nano>0n&&nano<=9007199254740991n?nano:null;
}
function estimatedStars(value:string,rate:number|null|undefined):number|null {
  const amount=nativeAmountNano(value);if(amount===null||!rate||!Number.isSafeInteger(rate))return null;
  const result=amount*BigInt(rate)/1000000000n;return result<=9007199254740991n?Number(result):null;
}
function CurrencyIcon({kind="stars",className=""}:{kind?:"stars"|"gram";className?:string}) {
  return <img className={`currency-icon ${className}`} src={kind==="stars"?"/assets/payment/star.png":"/assets/payment/gram.png"} alt={kind==="stars"?"Telegram Stars":"TON"}/>;
}

function GiftImage({gift, className=""}:{gift:GiftItem;className?:string}) {
  return gift.image
    ? <img className={`gift-image ${className}`} src={imageSrc(gift)} alt={gift.name} loading="lazy" />
    : <div className={`gift-placeholder ${className}`}><Package size={28}/><small>Нет модели</small></div>;
}
function PrizeVisual({prize,className=""}:{prize:CasePrize;className?:string}) {
  const {byId}=React.useContext(CatalogContext);
  if(isStarPrize(prize)) {
    const amount=starPrizeAmount(prize);
    return <div className={`star-prize-visual ${starTier(amount)} ${className}`}><CurrencyIcon/><b>{fmt(amount)}</b></div>;
  }
  const gift=byId.get(prize.gift_id);
  return gift?<GiftImage gift={gift} className={className}/>:<div className="gift-placeholder">?</div>;
}
function ConfettiBurst() {
  return <div className="confetti-burst" aria-hidden="true">{Array.from({length:18},(_,i)=><span key={i} style={{left:`${(i*37)%100}%`,animationDelay:`${(i%6)*.08}s`}}/>)}</div>;
}
function StarPrice({value}:{value:number}) {
  return <span className="star-price"><CurrencyIcon/>{fmt(value)}</span>;
}
// Audio is only unlocked from an explicit click. It never affects a draw or its result.
const CASE_SOUND_KEY="cg_case_sound_v1";
function readCaseSound():boolean {
  try{return localStorage.getItem(CASE_SOUND_KEY)!=="off";}catch{return true;}
}
function caseReelTile(x:unknown,stride:number,stopIndex:number):number {
  return typeof x==="number"&&Number.isFinite(x)?Math.max(0,Math.min(stopIndex,Math.floor(-x/stride+.5))):0;
}
type ReelResultSound="win"|"loss"|"even";
// Classify the actual batch, not the animation or the mere presence of a gift.
function caseResultSound(c:CaseItem,prizes:CasePrize[],byId:Map<string,GiftItem>):ReelResultSound {
  if(!prizes.length)return "even";
  let value=0;
  for(const prize of prizes){
    const amount=isStarPrize(prize)?starPrizeAmount(prize):byId.get(prize.gift_id)?.price_stars;
    if(typeof amount!=="number"||!Number.isFinite(amount)||amount<0)return "even";
    value+=amount;
  }
  const cost=c.price_stars*prizes.length;
  return value>cost?"win":value<cost?"loss":"even";
}
type ReelVoice={source:AudioScheduledSourceNode;nodes:AudioNode[]};
class CaseReelAudio {
  private context:AudioContext|null=null;
  private noise:AudioBuffer|null=null;
  private reel:{voice:ReelVoice;filter:BiquadFilterNode;gain:GainNode}|null=null;
  private tick:ReelVoice|null=null;
  private notes=new Set<ReelVoice>();
  private lastTick=-Infinity;
  private lastSpinUpdate=-Infinity;
  constructor(private enabled:boolean){}
  setEnabled(value:boolean){this.enabled=value;if(!value)this.stop();}
  unlock(){
    if(!this.enabled)return;
    try{
      const Audio=window.AudioContext||(window as Window & {webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
      if(!Audio)return;
      if(!this.context||this.context.state==="closed"){
        this.stop();
        this.context=new Audio();
        this.noise=null;
        this.lastTick=-Infinity;
      }
      if(this.context.state!=="running")void this.context.resume().catch(()=>{});
    }catch{/* Sound is optional. */}
  }
  private active(){
    return this.enabled&&this.context?.state==="running"&&!document.hidden?this.context:null;
  }
  private release(voice:ReelVoice|null){
    if(!voice)return;
    voice.source.onended=null;
    try{voice.source.stop();}catch{}
    for(const node of voice.nodes){try{node.disconnect();}catch{}}
  }
  stop(){
    this.release(this.reel?.voice||null);this.reel=null;
    this.release(this.tick);this.tick=null;
    for(const voice of this.notes)this.release(voice);
    this.notes.clear();
    this.lastSpinUpdate=-Infinity;
    this.lastTick=-Infinity;
  }
  // A continuous, soft mechanical rolling sound. Its pitch and level follow reel progress.
  spin(progress:number){
    const context=this.active();
    if(!context||!Number.isFinite(progress))return;
    const remaining=1-Math.max(0,Math.min(1,progress));
    const now=context.currentTime;
    try{
      if(!this.reel){
        if(!this.noise){
          this.noise=context.createBuffer(1,Math.ceil(context.sampleRate*2),context.sampleRate);
          const samples=this.noise.getChannelData(0);
          let smooth=0;
          for(let i=0;i<samples.length;i++){
            smooth=.73*smooth+.27*(Math.random()*2-1);
            // Short seam fade prevents a click at the loop boundary.
            samples[i]=smooth*Math.min(1,i/128,(samples.length-1-i)/128);
          }
        }
        const source=context.createBufferSource(),filter=context.createBiquadFilter(),gain=context.createGain();
        source.buffer=this.noise;source.loop=true;
        filter.type="bandpass";filter.Q.value=.65;
        filter.frequency.value=170+1050*remaining;
        gain.gain.value=.0001;
        source.connect(filter);filter.connect(gain);gain.connect(context.destination);
        const voice={source,nodes:[source,filter,gain]};
        this.reel={voice,filter,gain};
        source.start(now);
        this.lastSpinUpdate=-Infinity;
      }
      if(now-this.lastSpinUpdate>=.045){
        this.lastSpinUpdate=now;
        this.reel.filter.frequency.setTargetAtTime(170+1050*remaining,now,.045);
        this.reel.gain.gain.setTargetAtTime(.025+.085*remaining,now,.035);
      }
    }catch{this.release(this.reel?.voice||null);this.reel=null;}
  }
  private tone(context:AudioContext,hz:number,endHz:number,start:number,duration:number,volume:number,type:OscillatorType="sine"):ReelVoice {
    const oscillator=context.createOscillator(),gain=context.createGain();
    const voice={source:oscillator,nodes:[oscillator,gain]};
    try{
      oscillator.type=type;
      oscillator.frequency.setValueAtTime(hz,start);
      oscillator.frequency.exponentialRampToValueAtTime(endHz,start+duration);
      gain.gain.setValueAtTime(.0001,start);
      gain.gain.linearRampToValueAtTime(volume,start+.009);
      gain.gain.exponentialRampToValueAtTime(.0001,start+duration);
      oscillator.connect(gain);gain.connect(context.destination);
      oscillator.onended=()=>{
        if(this.tick===voice)this.tick=null;
        this.notes.delete(voice);
        for(const node of voice.nodes){try{node.disconnect();}catch{}}
      };
      oscillator.start(start);oscillator.stop(start+duration+.005);
      return voice;
    }catch(error){this.release(voice);throw error;}
  }
  play(){
    const context=this.active();if(!context)return;
    const now=context.currentTime;
    if(now-this.lastTick<.06)return;
    this.lastTick=now;
    this.release(this.tick);this.tick=null;
    try{this.tick=this.tone(context,820,440,now,.032,.022);}catch{}
  }
  finish(result:ReelResultSound){
    this.stop();
    const context=this.active();if(!context)return;
    const now=context.currentTime;
    // Original short motifs, all end before the existing 650 ms result transition.
    // A loss never triggers a celebratory sound, even if it includes NFT prizes.
    const melody: [number,number,number,number][] = result==="win"?
      [[523.25,0,.15,.043],[659.25,.085,.16,.043],[783.99,.17,.18,.043],[1046.5,.255,.33,.055],[523.25,.255,.33,.025]]:
      result==="loss"?[[329.63,0,.19,.042],[261.63,.13,.22,.04],[220,.27,.31,.036]]:
      [[440,0,.16,.032],[440,.16,.23,.025]];
    try{
      for(const [hz,offset,duration,volume] of melody){
        const voice=this.tone(context,hz,hz,now+offset,duration,volume,result==="win"?"triangle":"sine");
        this.notes.add(voice);
      }
    }catch{this.stop();}
  }
  dispose(){
    this.stop();
    const context=this.context;
    this.context=null;this.noise=null;
    try{if(context&&context.state!=="closed")void context.close().catch(()=>{});}catch{}
  }
}
function CaseRoulette({c,selected,fast,onComplete,audio}:{c:CaseItem;selected:CasePrize[];fast:boolean;onComplete:()=>void;audio:CaseReelAudio}) {
  const {byId}=React.useContext(CatalogContext);
  const stopIndex=35;
  const tileWidth=54;
  const tileGap=8;
  const stride=tileWidth+tileGap;
  const prizeKey=selected.map(prize=>prize.gift_id).join("|");
  const tracks=useMemo(()=>selected.map((prize)=>{
    const source=c.items.length?c.items:[prize];
    const items=Array.from({length:48},()=>source[Math.floor(Math.random()*source.length)]);
    items[stopIndex]=prize;
    return items;
  }),[c.id,prizeKey]);
  const viewportRef=useRef<HTMLDivElement>(null);
  const completedLanes=useRef<Set<number>>(new Set());
  const lastSoundTile=useRef(0);
  useEffect(()=>()=>audio.stop(),[audio]);
  const onCompleteRef=useRef(onComplete);
  const [padding,setPadding]=useState(0);
  const [stopped,setStopped]=useState(false);
  useEffect(()=>{onCompleteRef.current=onComplete;},[onComplete]);
  useEffect(()=>{
    const update=()=>{
      const width=viewportRef.current?.clientWidth||Math.min(window.innerWidth,600);
      setPadding(Math.max(0,(width-tileWidth)/2));
    };
    update();
    const observer=typeof ResizeObserver!=="undefined"&&viewportRef.current?new ResizeObserver(update):null;
    if(observer&&viewportRef.current)observer.observe(viewportRef.current);
    window.addEventListener("resize",update);
    return()=>{observer?.disconnect();window.removeEventListener("resize",update);};
  },[]);
  useEffect(()=>{
    if(!stopped)return;
    const timer=window.setTimeout(()=>onCompleteRef.current(),650);
    return()=>window.clearTimeout(timer);
  },[stopped]);
  const laneComplete=(lane:number)=>{
    if(completedLanes.current.has(lane))return;
    completedLanes.current.add(lane);
    if(completedLanes.current.size===tracks.length){audio.finish(caseResultSound(c,selected,byId));setStopped(true);}
  };
  return <div className="case-roulette-multi" ref={viewportRef}>
    <div className="case-roulette-lanes">
      {tracks.map((track,lane)=> <div className="case-roulette-lane" key={`lane-${lane}`}>
        <div className="case-wheel-window case-wheel-window-opening case-roulette-window">
          <motion.div className="case-wheel-track case-wheel-track-opening case-roulette-track"
            style={{paddingLeft:padding}}
            initial={{x:0}}
            animate={{x:-(stopIndex*stride)}}
            transition={{duration:fast?1.15:6.2,ease:[0.08,0.72,0.12,1]}}
            onUpdate={values=>{
              if(lane!==0||completedLanes.current.has(0))return;
              if(typeof values.x==="number")audio.spin(-values.x/(stride*stopIndex));
              const tile=caseReelTile(values.x,stride,stopIndex);
              if(tile>lastSoundTile.current){
                lastSoundTile.current=tile;
                if(tile<stopIndex)audio.play();
              }
            }}
            onAnimationComplete={()=>laneComplete(lane)}>
            {track.map((prize,index)=><div
              className={`case-wheel-item case-roulette-item${stopped&&index===stopIndex?" is-winner":""}`}
              key={`${lane}-${prize.gift_id}-${index}`}>
              <PrizeVisual prize={prize}/>
            </div>)}
          </motion.div>
        </div>
      </div>)}
    </div>
  </div>;
}
function CaseMultiPreview({c,count}:{c:CaseItem;count:number}) {
  const {byId}=React.useContext(CatalogContext);
  const rows=useMemo(()=>Array.from({length:count},()=>{
    const source=c.items.length?c.items:[{gift_id:"stars-2",weight_bp:10000}];
    const shuffled=[...source].sort(()=>Math.random()-.5);
    return Array.from({length:Math.max(14,shuffled.length)},(_,i)=>shuffled[i%shuffled.length]);
  }),[c.id,count]);
  return <div className={`case-idle-preview ${count===1?"is-single":"is-multi"}`}>
    {rows.map((row,lane)=><div className="case-multi-preview-row case-idle-window" key={`${c.id}-${count}-${lane}`}>
      <div className="case-idle-track" style={{animationDuration:`${row.length*(count===1?2.5:1.8)}s`,animationDelay:`-${lane*3}s`}}>
        {[0,1].map(copy=><div className="case-idle-group" key={copy} aria-hidden={copy===1?true:undefined}>{row.map((prize,i)=><div className="case-idle-cell" key={`${i}-${prize.gift_id}`}>
          <PrizeVisual prize={prize}/>{count===1&&<><b>{prizeName(prize,byId)}</b><StarPrice value={isStarPrize(prize)?starPrizeAmount(prize):byId.get(prize.gift_id)?.price_stars||0}/></>}
        </div>)}</div>)}
      </div>
    </div>)}
  </div>;
}

function Button({children,onClick,kind="primary",disabled=false}:{children:React.ReactNode;onClick:()=>void;kind?:"primary"|"white"|"ghost"|"danger";disabled?:boolean}) {
  return <motion.button type="button" className={`btn btn-${kind}`} whileTap={disabled?undefined:{scale:.97}} transition={{type:"spring",stiffness:380,damping:28}} onClick={onClick} disabled={disabled}>{children}</motion.button>;
}
function Modal({children,onClose,title="CloudeGift",className=""}:{children:React.ReactNode;onClose:()=>void;title?:string;className?:string}) {
  const reduced=useReducedMotion();
  const isPlayerSheet=className==="player-stats-modal"||className==="rating-modal";
  const cardRef=useRef<HTMLDivElement>(null);
  const closeRef=useRef(onClose);
  closeRef.current=onClose;
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const unlock=lockModalScroll();
    cardRef.current?.focus({preventScroll:true});
    const handleKey=(event:KeyboardEvent)=>{
      const dialogs=document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if(dialogs[dialogs.length-1]!==cardRef.current)return;
      if(event.key==="Escape"){event.preventDefault();event.stopPropagation();closeRef.current();}
      if(event.key!=="Tab")return;
      const elements=Array.from(cardRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')||[]).filter(el=>el.getClientRects().length>0);
      const first=elements[0],last=elements[elements.length-1];
      if(!first){event.preventDefault();return;}
      if(event.shiftKey&&(document.activeElement===first||document.activeElement===cardRef.current)){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===cardRef.current)){event.preventDefault();first.focus();}
    };
    document.addEventListener("keydown",handleKey);
    return()=>{unlock();document.removeEventListener("keydown",handleKey);if(modalScrollLocks===0&&previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  return <motion.div className={`modal-backdrop${isPlayerSheet?" player-stats-backdrop":""}`} initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduced?0:.28}} onClick={onClose}>
    <motion.div ref={cardRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`modal-card ${className}`} initial={{opacity:isPlayerSheet?1:0,y:reduced?0:isPlayerSheet?"100%":48,scale:reduced||isPlayerSheet?1:.97}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:isPlayerSheet?1:0,y:reduced?0:isPlayerSheet?"100%":30,scale:reduced||isPlayerSheet?1:.985}} transition={reduced?{duration:0}:isPlayerSheet?{y:{type:"spring",stiffness:290,damping:30,mass:.9},opacity:{duration:.2}}:{type:"spring",stiffness:300,damping:32,mass:1}} onClick={e=>e.stopPropagation()}>
      {!isPlayerSheet&&<><span className="sheet-grabber" aria-hidden="true"/><button className="modal-close" aria-label="Закрыть" onClick={onClose}><X size={19}/></button></>}
      {children}
    </motion.div>
  </motion.div>;
}

// Ask after Telegram has rendered its initial viewport; retry once if ignored.
// Once fullscreen has been entered, never force it again after a user's exit.
let cloudeViewportStarted = false;
function initCloudeViewport(tg: TelegramWebApp | undefined) {
    if (!tg || cloudeViewportStarted) return;
    cloudeViewportStarted = true;
    const root = document.documentElement;
    let entered = tg.isFullscreen === true;
    let unsupported = false;
    let attempts = 0;
    let lastAttempt = 0;
    let autoCancelled = document.visibilityState === "hidden" || tg.isActive === false;
    const cancelAuto = () => { autoCancelled = true; };
    const visible = () => document.visibilityState !== "hidden" && tg.isActive !== false;
    tg.onEvent?.("deactivated", cancelAuto);
    document.addEventListener("visibilitychange", () => { if (!visible()) cancelAuto(); });
    const sync = () => {
        if (tg.isFullscreen === true) entered = true;
        root.classList.toggle("cloude-fullscreen", tg.isFullscreen === true);
        root.classList.toggle("cloude-fullscreen-capable", !unsupported && capable);
    };
    const expand = () => { try { tg.expand(); } catch (_) {} };
    const capable = !!tg.initData && typeof tg.requestFullscreen === "function" && (!tg.isVersionAtLeast || tg.isVersionAtLeast("8.0"));
    const request = () => {
        if (autoCancelled || !visible() || !capable || unsupported || entered || tg.isFullscreen || attempts >= 2 || (attempts && Date.now() - lastAttempt < 850)) return;
        attempts++; lastAttempt = Date.now();
        try { tg.requestFullscreen?.(); } catch (_) { expand(); }
        sync();
    };
    try { tg.ready(); } catch (_) {}
    expand();
    sync();
    try { tg.setHeaderColor?.("#101113"); } catch (_) {}
    if (!capable) return;
    tg.onEvent?.("fullscreenChanged", sync);
    tg.onEvent?.("fullscreenFailed", (event?: {error?: string}) => {
        if (event?.error === "UNSUPPORTED") unsupported = true;
        if (event?.error === "ALREADY_FULLSCREEN") entered = true;
        sync();
        if (!tg.isFullscreen && !autoCancelled && visible()) expand();
    });
    tg.onEvent?.("activated", sync);
    // A stable viewport event can arrive before the first timer.
    tg.onEvent?.("viewportChanged", (event?: {isStateStable?: boolean}) => {
        if (event?.isStateStable && !attempts) window.setTimeout(request, 180);
    });
    window.setTimeout(request, 650);
    window.setTimeout(request, 2400);
}
function requestCloudeFullscreen() {
    const tg = window.Telegram?.WebApp;
    if (!tg) return;
    try { tg.expand(); } catch (_) {}
    try { if (!tg.isFullscreen) tg.requestFullscreen?.(); } catch (_) {}
}

function tonDepositStatus(info: DepositInfo|null, failed: boolean, ready: boolean, admin: boolean) {
    if(failed)return "Не удалось связаться с сервером. Повторяем…";
    if(!info)return "Проверяем подключение…";
    if(ready)return "Автоматическое зачисление";
    if(!admin)return info.enabled?"Проверка сети TON временно недоступна":"Пополнение TON временно недоступно";
    switch(info.status){
      case "disabled": return "TON выключен: GRAM_DEPOSITS_ENABLED=1";
      case "invalid_rate": return "Задайте курс GRAM_STARS_PER_GRAM";
      case "invalid_wallet": return "Проверьте GRAM_WALLET_ADDRESS";
      case "connecting": return "Подключаемся к TON Center…";
      case "indexer_auth": return "TON Center: проверьте API-ключ";
      case "indexer_rate_limit": return "TON Center: лимит запросов, повторяем…";
      case "indexer_network": return "TON Center: нет связи, повторяем…";
      case "indexer_http": return "TON Center: ошибка HTTP, повторяем…";
      case "indexer_response": return "TON Center: проверка ответа не прошла";
      default: return info.enabled?"Проверка сети временно недоступна":"Пополнение TON не настроено";
    }
}

export default function App() {
  const [catalog,setCatalog]=useState<Catalog>(emptyCatalog);
  const {gifts,byId}=catalog;
  const [introVisible,setIntroVisible]=useState(true);
  const finishIntro=React.useCallback(()=>setIntroVisible(false),[]);
  const [initialUi]=useState(readUiSession);
  const [page,setPage]=useState<Page>(initialUi.page);
  const [menuOpen,setMenuOpen]=useState(false);
  const menuToggleRef=useRef<HTMLButtonElement|null>(null);
  const [pageHistory,setPageHistory]=useState<Page[]>([]);
  const [activeCase,setActiveCase]=useState<CaseItem|null>(null);
  const [modalGift,setModalGift]=useState<GiftItem|null>(null);
  const [leaderSelection,setLeaderSelection]=useState<{row:LeaderRow;rank:number}|null>(null);
  const [ratingSelection,setRatingSelection]=useState<ProfileRating|null>(null);
  const [modalInventoryUid,setModalInventoryUid]=useState("");
  const [upgradeInitialUid,setUpgradeInitialUid]=useState("");
  useEffect(()=>{if(page!=="upgrade")setUpgradeInitialUid("");},[page]);
  const [resultGift,setResultGift]=useState<GiftItem|null>(null);
  const [lastWonInventoryUid,setLastWonInventoryUid]=useState("");
  const [resultStars,setResultStars]=useState<number|null>(null);
  const [roulettePrizes,setRoulettePrizes]=useState<CasePrize[]|null>(null);
  const [batchResults,setBatchResults]=useState<CasePrize[]|null>(null);
  const [caseOpenCount,setCaseOpenCount]=useState(1);
  const [caseFastMode,setCaseFastMode]=useState(false);
  const [rouletteFastMode,setRouletteFastMode]=useState(false);
  const [opening,setOpening]=useState(false);
  const [upgradeBusy,setUpgradeBusy]=useState(false);
  // Keep the server snapshot out of the presentation until the game has visibly stopped.
  const gamePresentation=useRef({busy:false,epoch:0});
  const setGameBusy=(busy:boolean)=>{
    gamePresentation.current={busy,epoch:gamePresentation.current.epoch+1};
    setUpgradeBusy(busy);
  };
  const reducedMotion=useReducedMotion();
  const [toast,setToast]=useState<Notice|null>(null);
  const noticeId=useRef(0);
  const paymentCursor=useRef<number|null>(null);
  const knownInventory=useRef<Set<string>|null>(null);
  const [actionBusy,setActionBusy]=useState(false);
  const actionLock=useRef(false);
  const invoiceLock=useRef(false);
  const beginAction=()=>{if(actionLock.current)return false;actionLock.current=true;setActionBusy(true);return true;};
  const endAction=()=>{actionLock.current=false;setActionBusy(false);};
  const [balance,setBalance]=useState<number>(0);
  const [inventory,setInventory]=useState<OwnedGift[]>([]);
  const [search,setSearch]=useState("");
  const [sort,setSort]=useState<"asc"|"desc">("asc");
  const [rarityFilter,setRarityFilter]=useState("Все");
  const [promo,setPromo]=useState("");
  const [topupOpen,setTopupOpen]=useState(initialUi.topup);
  const [topupMethod,setTopupMethod]=useState<PaymentMethod>(initialUi.method);
  const [topupAmount,setTopupAmount]=useState("1000");
  const [gramAmount,setGramAmount]=useState("10");
  const [gramInfo,setGramInfo]=useState<DepositInfo|null>(null);
  const [gramFailed,setGramFailed]=useState(false);
  const gramWallet=gramInfo?.wallet_address||"";
  const gramMemo=gramInfo?.memo||"";
  const gramReady=!!(gramInfo?.ready&&gramInfo.enabled&&gramWallet&&gramMemo);
  const gramEstimate=estimatedStars(gramAmount,gramInfo?.stars_per_gram);
  const [withdrawOpen,setWithdrawOpen]=useState(false);
  const [withdrawType,setWithdrawType]=useState<"stars"|"gift">("stars");
  const [withdrawAmount,setWithdrawAmount]=useState("1500");
  const [withdrawDestination,setWithdrawDestination]=useState("");
  const [withdrawInventoryUids,setWithdrawInventoryUids]=useState<string[]>([]);
  const [withdrawals,setWithdrawals]=useState<WithdrawalRequest[]>([]);
  const [liveDrops,setLiveDrops]=useState<any[]>([]);
  const [token,setToken]=useState("");
  const [profile,setProfile]=useState<any>(null);
  const [isAdmin,setIsAdmin]=useState(false);
  const [authStatus,setAuthStatus]=useState<"checking"|"ready"|"telegram_required"|"error">("checking");
  const [authError,setAuthError]=useState("");
  const [shopCategory,setShopCategory]=useState("Все");
  const [freeCaseInfo,setFreeCaseInfo]=useState<any>(null);
  const [freeCaseRemainingMs,setFreeCaseRemainingMs]=useState(0);
  const [freeCaseModalOpen,setFreeCaseModalOpen]=useState(false);
  const [freeCaseTaskCheck,setFreeCaseTaskCheck]=useState<{channel:boolean}|null>(null);
  const [freeCaseChecking,setFreeCaseChecking]=useState(false);

  const tg = window.Telegram?.WebApp;
  const user = tgUser();
  const displayName = profile?.first_name || [user?.first_name,user?.last_name].filter(Boolean).join(" ") || "Пользователь";
  const userId = profile?.tg_id || user?.id || "";
  const photoUrl = profile?.photo_url || user?.photo_url || "";
  const adminAllowed = isAdmin;

  useEffect(()=>{if(authStatus==="ready")saveUiSession(page,topupMethod,topupOpen);},[authStatus,page,topupMethod,topupOpen]);

  useEffect(()=>{
    initCloudeViewport(tg);
    if(!tg?.initData){
      setAuthStatus("telegram_required");
      return;
    }
    let active=true;
    api("/api/auth/telegram",{
      init_data:tg.initData,
      start_param:tg.initDataUnsafe?.start_param || ""
    }).then(async (res:any)=>{
      if(!active)return;
      setToken(res.access_token);
      setAuthToken(res.access_token);
      setProfile(res.user);
      setIsAdmin(!!res.user?.is_admin);
      const [me,serverGifts,serverCases]=await Promise.all([
        api<any>("/api/me"),
        api<GiftItem[]>("/api/catalog/gifts"),
        api<CaseItem[]>("/api/cases")
      ]);
      if(!active)return;
      if(!serverGifts.length || !serverCases.length)throw new Error("Сервер вернул пустой каталог кейсов или подарков.");
      setCatalog({gifts:serverGifts,cases:serverCases,byId:new Map(serverGifts.map(g=>[g.id,g]))});
      setBalance(Number(me.user?.balance)||0);
      setInventory((me.inventory||[]).map((x:any)=>({uid:String(x.inventory_id),giftId:x.gift_id,acquiredAt:Date.parse(x.acquired_at)})));
      paymentCursor.current=Number(me.deposit_cursor)||0;
      knownInventory.current=new Set((me.inventory||[]).map((x:any)=>String(x.inventory_id)));
      setAuthStatus("ready");
    }).catch((error:any)=>{
      if(!active)return;
      setAuthError(error?.message||"Не удалось проверить Telegram-профиль");
      setAuthStatus("error");
    });
    return()=>{active=false;};
  },[]);
  // Sequential, visibility-aware polling. Discard snapshots taken across a local mutation.
  useEffect(()=>{
    if(!token||authStatus!=="ready")return;
    let alive=true;let running=false;let timer=0;
    const refresh=async()=>{
      if(!alive||running)return;
      running=true;window.clearTimeout(timer);
      try {
        if(document.visibilityState!=="hidden"){
          const before=accountSnapshot();
          const beforeGame=gamePresentation.current;
          const [requests,events,me]=await Promise.all([
            api<WithdrawalRequest[]>("/api/withdrawals"), api<any[]>("/api/live"), api<any>("/api/me")
          ]);
          if(!alive)return;
          setWithdrawals(requests);setLiveDrops(events);
          const after=accountSnapshot();
          if(!before.pending&&!after.pending&&before.version===after.version&&!actionLock.current&&!beforeGame.busy&&!gamePresentation.current.busy&&beforeGame.epoch===gamePresentation.current.epoch){
            setBalance(Number(me.user?.balance)||0);
            const next:OwnedGift[]=(me.inventory||[]).map((x:any)=>({uid:String(x.inventory_id),giftId:x.gift_id,acquiredAt:Date.parse(x.acquired_at)}));
            const old=knownInventory.current;
            const added=old?next.filter(item=>!old.has(item.uid)):[];
            knownInventory.current=new Set(next.map(item=>item.uid));
            setInventory(previous=>previous.length===next.length&&previous.every(item=>next.some(x=>x.uid===item.uid))?previous:next);
            const cursor=paymentCursor.current;
            const deposits:DepositEvent[]=(me.recent_deposits||[]).filter((row:DepositEvent)=>cursor!==null&&row.id>cursor);
            paymentCursor.current=Math.max(cursor||0,Number(me.deposit_cursor)||0);
            if(deposits.length){
              const amount=deposits.reduce((sum,row)=>sum+row.amount,0);
              notify(`+${fmt(amount)} Stars`,"payment","Баланс пополнен");
            }else if(added.length){
              notify(added.length===1?(byId.get(added[0].giftId)?.name||"Новый подарок"):`${added.length} подарка`,"gift","Коллекция обновлена");
            }
          }
        }
      }catch{}finally{running=false;if(alive)timer=window.setTimeout(refresh,document.visibilityState==="hidden"?12000:5000);}
    };
    const onVisible=()=>{if(document.visibilityState==="visible")void refresh();};
    void refresh();document.addEventListener("visibilitychange",onVisible);window.addEventListener("focus",onVisible);tg?.onEvent?.("activated",onVisible);
    return()=>{alive=false;window.clearTimeout(timer);document.removeEventListener("visibilitychange",onVisible);window.removeEventListener("focus",onVisible);tg?.offEvent?.("activated",onVisible);};
  },[token,authStatus,byId]);
  useEffect(()=>{
    if(!token||!topupOpen||topupMethod!=="gram")return;
    let alive=true;let timer=0;let running=false;
    const refresh=async()=>{
      if(!alive||running)return;running=true;window.clearTimeout(timer);
      try{const info=await api<DepositInfo>("/api/payments/gram");if(alive){setGramInfo(info);setGramFailed(false);}}
      catch{if(alive){setGramFailed(true);setGramInfo(previous=>previous?{...previous,ready:false}:null);}}
      finally{running=false;if(alive)timer=window.setTimeout(refresh,5000);}
    };
    const onVisible=()=>{if(document.visibilityState==="visible")void refresh();};
    void refresh();document.addEventListener("visibilitychange",onVisible);tg?.onEvent?.("activated",onVisible);
    return()=>{alive=false;window.clearTimeout(timer);document.removeEventListener("visibilitychange",onVisible);tg?.offEvent?.("activated",onVisible);};
  },[token,topupOpen,topupMethod]);
  useEffect(()=>{
    if(!token)return;
    refreshFreeCaseInfo().catch(()=>{});
  },[token]);
  useEffect(()=>{
    const deadline=Date.parse(freeCaseInfo?.next_open_at||"");
    if(page!=="case-detail" || activeCase?.id!=="free-case" || !Number.isFinite(deadline)){
      setFreeCaseRemainingMs(0);
      return;
    }
    let timer:number;
    const tick=()=>{
      const remaining=Math.max(0,deadline-Date.now());
      setFreeCaseRemainingMs(remaining);
      if(remaining>0)timer=window.setTimeout(tick,Math.min(remaining,1000));
    };
    tick();
    return ()=>window.clearTimeout(timer);
  },[page,activeCase?.id,freeCaseInfo?.next_open_at]);
  useEffect(()=>{
    if(!toast) return;
    const t=window.setTimeout(()=>setToast(null),toast.kind==="payment"?5200:3600);
    return ()=>window.clearTimeout(t);
  },[toast]);

  function notify(detail:string,kind?:Notice["kind"],title?:string){
    const type=kind||(/не удалось|не прош|не выполн|недостаточно|ошиб|не найден|потерян|пока не|не настро|некоррект|не подключ|не вернул/i.test(detail)?"error":/скопирован|добавлен|активирован|продан|выполнен|заявка принята/i.test(detail)?"success":"info");
    const headline=title||(type==="error"?"Не выполнено":type==="success"?"Готово":"Информация");
    setToast({id:++noticeId.current,title:headline,detail,kind:type});
    if(type==="error"||type==="success"||type==="payment"||type==="gift")tg?.HapticFeedback?.notificationOccurred(type==="error"?"error":"success");
  }
  async function refreshFreeCaseInfo(){
    if(!token)return null;
    const info:any=await api("/api/free-case");
    setFreeCaseInfo(info);
    return info;
  }
  const refreshAccount=async()=>{
    if(!token)return;
    const me:any=await api("/api/me");
    setBalance(me.user.balance);
    setInventory((me.inventory||[]).map((x:any)=>({uid:String(x.inventory_id),giftId:x.gift_id,acquiredAt:Date.parse(x.acquired_at)})));
  };
  const showTopup=()=>{if(gamePresentation.current.busy||actionLock.current)return;setMenuOpen(false);setTopupOpen(true);};
  const choosePaymentMethod=(method:PaymentMethod)=>{setTopupMethod(method);saveUiSession(page,method,true);};
  const closeTopup=()=>{setTopupOpen(false);saveUiSession(page,topupMethod,false);};
  const showGiftTopup=()=>{setTopupMethod("gift");setTopupOpen(true);};
  const copyText=async(value:string,label:string)=>{
    try{await navigator.clipboard.writeText(value);notify(`${label} скопирован`);}
    catch{notify("Не удалось скопировать. Выдели текст вручную.");}
  };
  const openGramTopup=()=>{
    if(!gramReady||gramFailed){notify("Проверка переводов сейчас недоступна.","error");return;}
    const amount=nativeAmountNano(gramAmount);
    if(amount===null||gramEstimate===null||gramEstimate<1){notify("Укажите сумму, за которую начисляется хотя бы 1 звезда.","error");return;}
    const params=new URLSearchParams({amount:String(amount),text:gramMemo});
    openExternalUrl(`https://app.tonkeeper.com/transfer/${encodeURIComponent(gramWallet)}?${params.toString()}`);
    notify("Проверьте адрес, сумму и memo. После подтверждения сети баланс обновится автоматически.","info","Перевод в Tonkeeper");
  };
  const addOwned=(giftId:string,uid:string)=>{
    if(!/^\d+$/.test(uid))throw new Error("Сервер не вернул ID предмета в инвентаре");
    knownInventory.current?.add(uid);
    setInventory(old=>old.some(item=>item.uid===uid)?old:[...old,{uid,giftId,acquiredAt:Date.now()}]);
    return uid;
  };
  const removeOwned=(uid:string)=>{knownInventory.current?.delete(uid);setInventory(old=>old.filter(x=>x.uid!==uid));};
  const ownedGift=(item:OwnedGift)=>byId.get(item.giftId);

  const go=(p:Page)=>{
    if(opening||upgradeBusy||gamePresentation.current.busy||actionLock.current){notify("Дождитесь результата");return;}
    setMenuOpen(false);
    tap();
    if(p!==page)setPageHistory(old=>[...old,page]);
    window.scrollTo({top:0,behavior:"instant"});
    setPage(p);
    if(p!=="case-detail")setActiveCase(null);
  };
  const goRoot=(p:Page)=>{if(opening||upgradeBusy||gamePresentation.current.busy||actionLock.current){notify("Дождитесь результата");return;}setMenuOpen(false);tap();setPageHistory([]);setPage(p);setActiveCase(null);window.scrollTo({top:0,behavior:"instant"});};
  const goBack=()=>{
    if(menuOpen){setMenuOpen(false);return;}
    if(opening||upgradeBusy||gamePresentation.current.busy||actionLock.current){notify("Дождитесь результата");return;}
    tap();
    const previous=pageHistory[pageHistory.length-1];
    if(previous){
      setPage(previous);
      setPageHistory(old=>old.slice(0,-1));
      if(previous!=="case-detail")setActiveCase(null);
    } else {
      setPage("games");setPageHistory([]);setActiveCase(null);
    }
  };
  useEffect(()=>{
    const back=tg?.BackButton;
    if(topupOpen||withdrawOpen||modalGift||leaderSelection||ratingSelection||resultGift||resultStars!==null||batchResults||freeCaseModalOpen||menuOpen||page!=="games"){
      back?.show();
      const handleBack=()=>{
        if(topupOpen){closeTopup();return;}
        if(withdrawOpen){setWithdrawOpen(false);return;}
        if(modalGift){setModalGift(null);setModalInventoryUid("");return;}
        if(leaderSelection){setLeaderSelection(null);return;}
        if(ratingSelection){setRatingSelection(null);return;}
        if(resultGift){setResultGift(null);return;}
        if(resultStars!==null){setResultStars(null);return;}
        if(batchResults){if(!actionLock.current)setBatchResults(null);return;}
        if(freeCaseModalOpen){setFreeCaseModalOpen(false);return;}
        if(menuOpen){setMenuOpen(false);menuToggleRef.current?.focus({preventScroll:true});return;}
        goBack();
      };
      back?.onClick(handleBack);
      return()=>{back?.offClick(handleBack);back?.hide();};
    }
    back?.hide();
  },[page,pageHistory,opening,upgradeBusy,actionBusy,topupOpen,topupMethod,withdrawOpen,modalGift,leaderSelection,ratingSelection,resultGift,resultStars,batchResults,freeCaseModalOpen,menuOpen]);
  useEffect(()=>{
    if(!menuOpen)return;
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!event.defaultPrevented){event.preventDefault();setMenuOpen(false);menuToggleRef.current?.focus({preventScroll:true});}};
    document.addEventListener("keydown",escape);
    return()=>document.removeEventListener("keydown",escape);
  },[menuOpen]);
  const openGiftModal=(gift:GiftItem,inventoryUid="")=>{if(!token)return;setModalGift(gift);setModalInventoryUid(inventoryUid);};

  const openFreeCaseTasks=async()=>{
    setFreeCaseModalOpen(true);
    setFreeCaseTaskCheck(null);
    if(token){
      try{await refreshFreeCaseInfo();}catch{}
    }
  };
  const openFreeCaseChannel=()=>{
    const url=freeCaseInfo?.channel_url;
    if(!freeCaseInfo?.channel_configured || !url){notify("Ссылка на канал ещё не настроена");return;}
    openTelegramUrl(url);
  };
  const verifyFreeCaseTasks=async()=>{
    if(!token){notify("Подключи Telegram и backend, чтобы проверить условия");return;}
    if(!beginAction())return;
    setFreeCaseChecking(true);
    try{
      const result:any=await api("/api/free-case/tasks/check",{});
      setFreeCaseInfo((old:any)=>({...old,...result}));
      setFreeCaseTaskCheck({channel:!!result.subscribed});
      if(result.tasks_complete){
        setFreeCaseModalOpen(false);
        notify("Условия выполнены. Бесплатный кейс открыт для тебя");
      }else if(!result.channel_configured){
        notify("Канал ещё не подключён к настройкам бота");
      }else{
        notify("Не все условия выполнены");
      }
    }catch(error:any){notify("Не удалось проверить условия: "+error.message);}
    finally{setFreeCaseChecking(false);endAction();}
  };

  async function openCase(c:CaseItem,fast=false) {
    if(!token){notify("Открой приложение через Telegram, чтобы играть");return;}
    if(opening||!beginAction())return;
    try {
    const count=c.id==="free-case"?1:Math.max(1,Math.min(5,caseOpenCount));
    const totalCost=c.price_stars*count;
    if(c.id==="free-case"){
      try{
        const info:any=await refreshFreeCaseInfo();
        if(!info?.tasks_complete){
          setFreeCaseTaskCheck({channel:!!info?.subscribed});
          setFreeCaseModalOpen(true);
          return;
        }
        if(!info?.can_open){
          notify(`Следующее открытие через ${formatCompactCountdown(Number(info?.remaining_ms)||0)}`);
          return;
        }
      }catch(error:any){notify("Не удалось проверить бесплатный кейс: "+error.message);return;}
    }
    if(totalCost>0 && balance<totalCost){notify("Недостаточно ⭐ на балансе");return;}
    tap();
    setOpening(true);
    setRoulettePrizes(null);
    setRouletteFastMode(c.id==="free-case"?false:fast);
    setBatchResults(null);
    setResultGift(null);
    setResultStars(null);
    setLastWonInventoryUid("");
    try {
      let prizes:CasePrize[]=[];
      if(c.id==="free-case") {
        const res:any=await api("/api/free-case/open",{});
        setBalance(res.balance);
        setFreeCaseInfo((old:any)=>({...old,can_open:false,next_open_at:res.next_open_at,remaining_ms:res.remaining_ms}));
        if(res.prize_type==="gift" && res.gift) {
          if(!res.inventory_id)throw new Error("Сервер не вернул ID выигранного NFT");
          prizes=[{gift_id:res.gift.id,weight_bp:0}];
          const inventoryUid=String(res.inventory_id);
          addOwned(res.gift.id,inventoryUid);
          setLastWonInventoryUid(inventoryUid);
        } else {
          prizes=[{gift_id:`stars-${res.star_reward||2}`,weight_bp:0}];
        }
      } else {
        const res:any=await api(`/api/cases/${c.id}/open-batch`,{count});
        setBalance(res.balance);
        prizes=(res.results||[]).map((result:any)=>({gift_id:result.gift_id,weight_bp:0,inventory_id:result.inventory_id||undefined}));
        let lastUid="";
        (res.results||[]).forEach((result:any)=>{
          if(!String(result.gift_id).startsWith("stars-")&&!result.inventory_id)throw new Error("Сервер не вернул ID выигранного NFT");
          if(result.inventory_id)lastUid=addOwned(result.gift_id,String(result.inventory_id));
        });
        if(lastUid)setLastWonInventoryUid(lastUid);
      }
      if(!prizes.length)throw new Error("Сервер не вернул результаты открытия");
      setRoulettePrizes(prizes);
    } catch(e:any) {
      setOpening(false);
      setRoulettePrizes(null);
      notify("Не удалось открыть кейс: "+e.message);
    }
    } finally {endAction();}
  }
  const finishRoulette=()=>{
    if(!roulettePrizes?.length)return;
    const prizes=roulettePrizes;
    setOpening(false);
    setRoulettePrizes(null);
    setRouletteFastMode(false);
    if(prizes.length===1){
      const prize=prizes[0];
      if(isStarPrize(prize))setResultStars(starPrizeAmount(prize));
      else {const gift=byId.get(prize.gift_id);if(gift)setResultGift(gift);}
    }else setBatchResults(prizes);
  };

  async function sellInventory(uid:string) {
    if(!token || !/^\d+$/.test(uid)){notify("Открой бота заново в Telegram");return;}
    const owned=inventory.find(x=>x.uid===uid);
    const gift=owned?byId.get(owned.giftId):undefined;
    if(!owned||!gift)return;
    if(!beginAction())return;
    try {
      const res:any=await api(`/api/inventory/${uid}/sell`,{});
      setBalance(res.balance);
      removeOwned(uid);setModalGift(null);setModalInventoryUid("");
      notify(`${gift.name} продан за ${fmt(gift.price_stars)} ⭐`);
    } catch(e:any){notify("Не удалось продать подарок: "+e.message);} finally {endAction();}
  }
  const batchSellable=(batchResults||[]).filter(prize=>!isStarPrize(prize)&&prize.inventory_id&&inventory.some(item=>item.uid===String(prize.inventory_id)));
  const batchSaleTotal=batchSellable.reduce((total,prize)=>total+(byId.get(prize.gift_id)?.price_stars||0),0);
  const sellBatchResults=async()=>{
    if(!token||!batchSellable.length||!batchSaleTotal||!beginAction())return;
    try{
      const res=await api<{balance:number;sold_for:number;inventory_ids:number[]}>("/api/inventory/sell-batch",{inventory_ids:batchSellable.map(prize=>prize.inventory_id)});
      setBalance(res.balance);res.inventory_ids.forEach(id=>removeOwned(String(id)));setBatchResults(null);
      notify(`Подарки проданы за ${fmt(res.sold_for)} ⭐`);
    }catch(e:any){notify("Не удалось продать подарки: "+e.message);}
    finally{endAction();}
  };
  const startGiftWithdrawal=(uid:string)=>{
    setWithdrawType("gift");setWithdrawInventoryUids([uid]);setWithdrawDestination("");
    setModalGift(null);setModalInventoryUid("");setWithdrawOpen(true);
  };
  const startStarsWithdrawal=()=>{
    setWithdrawType("stars");setWithdrawInventoryUids([]);setWithdrawDestination("");
    setWithdrawOpen(true);
  };
  async function submitWithdrawal() {
    if(!token){notify("Открой бота заново в Telegram");return;}
    const destination=withdrawDestination.trim();
    if(!destination){notify("Укажи адрес или Telegram для получения");return;}
    const amount=Math.max(1,Math.floor(Number(withdrawAmount)||0));
    if(withdrawType==="stars"&&amount<1500){notify("Минимальный вывод — 1500 ⭐");return;}
    if(withdrawType==="stars"&&amount>balance){notify("Недостаточно звёзд на балансе");return;}
    if(withdrawType==="gift"&&withdrawInventoryUids.length<2){notify("Выбери минимум 2 NFT");return;}
    if(withdrawType==="gift"&&withdrawInventoryUids.some(uid=>!inventory.some(x=>x.uid===uid))){notify("Один из подарков больше недоступен");return;}
    if(!beginAction())return;
    try {
      const body:any={asset_type:withdrawType,destination};
      if(withdrawType==="stars")body.amount=amount;
      else body.inventory_ids=withdrawInventoryUids.map(Number);
      const res:any=await api("/api/withdrawals",body);
      if(withdrawType==="stars")setBalance(res.balance??(balance-amount));
      else withdrawInventoryUids.forEach(removeOwned);
      setWithdrawals(old=>[{id:res.id,asset_type:withdrawType,amount:withdrawType==="stars"?amount:null,gift_id:null,gift_count:withdrawType==="gift"?withdrawInventoryUids.length:0,status:"pending",submitted_at:res.submitted_at,destination},...old]);
      setWithdrawOpen(false);
      notify("Заявка принята. Статус доступен в разделе «Вывести» → «Мои заявки».");
    } catch(e:any){notify("Не удалось создать заявку: "+e.message);} finally {endAction();}
  }

  async function buyGift(g:GiftItem) {
    if(!token){notify("Открой приложение через Telegram, чтобы покупать подарки");return;}
    if(balance<g.price_stars){notify("Недостаточно ⭐ на балансе");return;}
    if(!beginAction())return;
    try {
      const res:any=await api(`/api/shop/${g.id}/buy`,{});
      if(!res.inventory_id)throw new Error("Сервер не вернул ID покупки");
      setBalance(res.balance); addOwned(g.id,String(res.inventory_id));
      setModalGift(null); notify(`${g.name} добавлен в инвентарь`); tap();
    } catch(e:any){notify("Покупка не прошла: "+e.message);} finally {endAction();}
  }

  async function topup() {
    const amount=Number(topupAmount);
    if(!Number.isSafeInteger(amount)||amount<1||amount>1000000){notify("Введите целое число звёзд от 1 до 1 000 000.","error");return;}
    if(invoiceLock.current||!beginAction())return;
    invoiceLock.current=true;
    try {
      const res:any=await api("/api/payments/stars/invoice",{amount});
      if(res.invoice_url && tg?.openInvoice) {
        tg.openInvoice(res.invoice_url,(status)=>{
          invoiceLock.current=false;endAction();
          if(status==="paid")notify("Ожидаем подтверждение сервера.","info","Платёж принят Telegram");
          else if(status==="failed")notify("Платёж не прошёл.","error");
        });
        setTopupOpen(false);
        return;
      }
      notify("Откройте счёт в приложении Telegram.","info");
    }catch(error:any){notify("Не удалось создать счёт: "+(error?.message||"ошибка сервера"),"error");}
    invoiceLock.current=false;endAction();
  }

  async function redeemPromo() {
    if(!promo.trim()){notify("Введи промокод");return;}
    if(!beginAction())return;
    try {
      const res:any=await api("/api/promos/redeem",{code:promo.trim().toUpperCase()});
      setBalance(res.balance); setPromo(""); notify("Промокод активирован");
    } catch { notify("Промокод не найден или уже использован"); } finally {endAction();}
  }

  const shopItems=useMemo(()=>{
    return gifts.filter(g=>
      g.name.toLowerCase().includes(search.trim().toLowerCase()) &&
      (rarityFilter==="Все"||g.rarity===rarityFilter) &&
      (shopCategory==="Все"||g.rarity===shopCategory)
    ).sort((a,b)=>sort==="asc"?a.price_stars-b.price_stars:b.price_stars-a.price_stars);
  },[gifts,search,sort,rarityFilter,shopCategory]);

  if(introVisible || authStatus==="checking"){
    return <IntroSplash onDone={finishIntro} loop={!introVisible && authStatus==="checking"}/>;
  }
  if(authStatus!=="ready"){
    return <div className="app-shell auth-gate">
      <header className="topbar auth-topbar">
        <span className="brand-wordmark">Cloude Case</span>
      </header>
      <main className="auth-gate-content">
        <div className="auth-gate-card">
          <h1>{authStatus==="telegram_required"?"Откройте Cloude Case в Telegram":"Не удалось войти"}</h1>
          <p>{authStatus==="telegram_required"?"Баланс, инвентарь и игровые действия доступны только после проверки Telegram-профиля. Откройте приложение через кнопку бота.":authError||"Проверьте настройки бота и попробуйте открыть приложение ещё раз."}</p>
          {authStatus==="error"&&<button type="button" className="btn btn-primary" onClick={()=>window.location.reload()}>Повторить вход</button>}
        </div>
      </main>
    </div>;
  }

  const nav=[
    {id:"games" as Page,label:"Главная",icon:Grid3X3},
    {id:"shop" as Page,label:"Магазин",icon:ShoppingBag},
    {id:"leaders" as Page,label:"Лидеры",icon:Trophy},
    {id:"cases" as Page,label:"Кейсы",icon:Gift},
  ];
  const toggleMenu=()=>{tap();setMenuOpen(open=>!open);};
  const openNews=()=>{
    setMenuOpen(false);tap();
    openTelegramUrl("https://t.me/CloudeCaseNews");
  };

  return <CatalogContext.Provider value={catalog}><MotionConfig reducedMotion="user"><div data-ui-build={UI_BUILD} className={`app-shell ${page==="profile"?"is-profile":page==="games"?"is-games":page==="cases"?"is-cases":""}`}>
    <header className="topbar">
      <button className="brand" type="button" aria-label="Cloude Case — на главную" onClick={()=>goRoot("games")}>
        <span className="brand-wordmark">Cloude Case</span>
      </button>
      <button
        className="balance-pill header-balance"
        type="button"
        aria-label={`Баланс: ${fmt(balance)} звёзд. Пополнить баланс`}
        title="Пополнить баланс"
        onClick={showTopup}
        disabled={upgradeBusy}
      >
        <CurrencyIcon/><AnimatedBalance value={balance}/><Plus size={19} strokeWidth={2.6}/>
      </button>
    </header>
    {page!=="profile" && ["games","cases","case-detail","free-case"].includes(page) && <div className="global-live-wrap">{liveDrops.length>0&&<LiveFeed items={liveDrops}/>}</div>}

    <main className="main-content">
    <AnimatePresence mode="wait" initial={false}><motion.div key={page} className="screen-transition" initial={{opacity:0,y:reducedMotion?0:10}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reducedMotion?0:-6}} transition={{duration:reducedMotion?0:.20,ease:[.22,1,.36,1]}}>
      {!["games","leaders","shop","profile"].includes(page) && <button className="back-button global-back" onClick={goBack}><ArrowLeft size={18}/> Назад</button>}
      {page==="games" && <GamesHome onOpen={go} onToast={notify}/>}
      {page==="cases" && <CasesScreen onChoose={(c)=>{setActiveCase(c);setCaseOpenCount(1);setCaseFastMode(false);go("case-detail");}}/>}
      {page==="free-case" && <FreeCasesScreen onChoose={(c)=>{setActiveCase(c);setCaseOpenCount(1);setCaseFastMode(false);go("case-detail");}}/>}
      {page==="case-detail" && activeCase && <CaseDetail c={activeCase} opening={opening} roulettePrizes={roulettePrizes} rouletteFastMode={rouletteFastMode} openCount={caseOpenCount} fastMode={caseFastMode} onFastModeChange={setCaseFastMode} onCountChange={setCaseOpenCount} freeCaseRemainingMs={freeCaseRemainingMs} onOpen={(fast)=>openCase(activeCase,fast)} onRouletteComplete={finishRoulette}/>}
      {page==="shop" && <ShopScreen items={shopItems} search={search} setSearch={setSearch} sort={sort} setSort={setSort} rarity={rarityFilter} setRarity={setRarityFilter} onGift={(g)=>openGiftModal(g)} />}
      {page==="leaders" && <LeadersScreen token={token} photoUrl={photoUrl} onSelect={(row,rank)=>{tap();setLeaderSelection({row,rank});}}/>}
      {page==="profile" && <ProfileScreen token={token} userId={userId} onCases={()=>go("cases")} onLeaders={()=>goRoot("leaders")} name={displayName} photoUrl={photoUrl} balance={balance} inventory={inventory} onTopup={showTopup} onWithdraw={startStarsWithdrawal} onGift={(g,uid)=>openGiftModal(g,uid)} onAdmin={()=>go("admin")} isAdmin={adminAllowed} onRating={rating=>{tap();setRatingSelection(rating);}}/> }
      {page==="upgrade" && <UpgradeScreen inventory={inventory} balance={balance} onBalance={setBalance} initialUid={upgradeInitialUid} token={token} onBack={goBack} onRemove={removeOwned} onAdd={addOwned} onToast={notify} onBusy={setGameBusy}/>}
      {page==="slots" && <SlotsScreen balance={balance} setBalance={setBalance} token={token} onToast={notify} onPrize={addOwned} onBusy={setGameBusy}/>}
      {page==="mines" && <MinesScreen balance={balance} setBalance={setBalance} token={token} onToast={notify}/>}
      {page==="admin" && <AdminScreen onBack={goBack} token={token} onToast={notify} ownId={userId} onRefresh={refreshAccount} />}
    </motion.div></AnimatePresence>
    </main>

    {NAV_PAGES.includes(page) && <>
      <AnimatePresence>{menuOpen&&<motion.div key="nav-scrim" className="nav-v9-scrim" aria-hidden="true" onClick={()=>setMenuOpen(false)} initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reducedMotion?0:.18}}/>}</AnimatePresence>
      <div className="nav-v9-dock">
        <AnimatePresence initial={false}>{menuOpen&&<motion.nav id="quick-menu" key="quick-menu" className="nav-v9-extra" aria-label="Дополнительная навигация" initial={{opacity:0,y:reducedMotion?0:26,scale:reducedMotion?1:.94}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:reducedMotion?0:18,scale:reducedMotion?1:.96}} transition={reducedMotion?{duration:0}:{type:"spring",stiffness:390,damping:33,mass:.85}}>
          <button type="button" onClick={()=>go("upgrade")}><TrendingUp size={22} strokeWidth={2}/><span>Апгрейд</span></button>
          <button type="button" onClick={openNews}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></svg><span>Новости</span></button>
          <button type="button" className={page==="profile"?"active":""} aria-current={page==="profile"?"page":undefined} onClick={()=>goRoot("profile")}><UserCircle size={23} strokeWidth={2}/><span>Профиль</span></button>
          <button type="button" className="nav-fullscreen-action" onClick={()=>{requestCloudeFullscreen();setMenuOpen(false);}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg><span>На весь экран</span></button>
        </motion.nav>}</AnimatePresence>
        <nav className="bottom-nav nav-v9-main" aria-label="Основная навигация">
          {nav.map(n=><button type="button" key={n.id} aria-current={page===n.id?"page":undefined} className={`${page===n.id?"active":""}${n.id==="leaders"?" nav-v9-center":""}`} onClick={()=>goRoot(n.id)}>
            {page===n.id&&n.id!=="leaders"&&<motion.span className="nav-active-pill" layoutId="navigation-pill" transition={{type:"spring",stiffness:360,damping:34}}/>}<n.icon size={n.id==="leaders"?26:21} strokeWidth={2}/><span className="nav-label">{n.label}</span>
          </button>)}
          <button type="button" ref={menuToggleRef} className={`nav-v9-toggle${menuOpen?" menu-open":""}${page==="profile"?" profile-active":""}`} aria-expanded={menuOpen} aria-controls="quick-menu" aria-label={menuOpen?"Закрыть меню":"Меню"} onClick={toggleMenu}>
            <motion.span className="nav-v9-menu-glyph" initial={false} animate={{rotate:reducedMotion?0:menuOpen?90:0}} transition={{type:"spring",stiffness:380,damping:28}}>{menuOpen?<X size={23} strokeWidth={2.2}/>:<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M5 6h14M5 12h14M5 18h10"/></svg>}</motion.span><span className="nav-label">Меню</span>
          </button>
        </nav>
      </div>
    </>}
    </div>
    <div className="app-overlays">
    <AnimatePresence>
      {ratingSelection&&<Modal key="profile-rating" title="Рейтинг профиля" className="rating-modal" onClose={()=>setRatingSelection(null)}><RatingSheet rating={ratingSelection} onClose={()=>setRatingSelection(null)}/></Modal>}
      {leaderSelection && <Modal key="leader-stats" title="Статистика игрока" className="player-stats-modal" onClose={()=>setLeaderSelection(null)}><LeaderStatsSheet row={leaderSelection.row} rank={leaderSelection.rank} token={token} onClose={()=>setLeaderSelection(null)}/></Modal>}
      {modalGift && <Modal key="gift-detail" onClose={()=>{setModalGift(null);setModalInventoryUid("");}}>
        <div className="gift-modal">
          <motion.div className="gift-modal-art live-gift-art" initial={{opacity:0,scale:reducedMotion?1:.92}} animate={{opacity:1,scale:1}} transition={{type:"spring",stiffness:260,damping:24}}><GiftImage gift={modalGift}/></motion.div>
          <h2>{modalGift.name}</h2>
          <div className={`rarity ${rarityClass(modalGift.rarity)}`}>{modalGift.rarity}</div>
          <StarPrice value={modalGift.price_stars}/>
          {modalInventoryUid ? <>
            <div className="inventory-modal-actions">
              <Button onClick={()=>startGiftWithdrawal(modalInventoryUid)}><ArrowDownToLine size={17}/> Вывести</Button>
              <Button kind="ghost" onClick={()=>{setUpgradeInitialUid(modalInventoryUid);setModalGift(null);setModalInventoryUid("");go("upgrade");}}><TrendingUp size={17}/> Улучшить</Button>
              <Button disabled={actionBusy} kind="white" onClick={()=>sellInventory(modalInventoryUid)}>Продать за <CurrencyIcon/> {fmt(modalGift.price_stars)}</Button>
            </div>
            <p className="modal-hint">Продажа зачислит указанную каталожную стоимость на баланс.</p>
          </> : <>
            <Button disabled={actionBusy} kind="white" onClick={()=>buyGift(modalGift)}>Купить за <CurrencyIcon/> {fmt(modalGift.price_stars)}</Button>
            <p className="modal-hint">Подарок появится в твоём инвентаре</p>
          </>}
        </div>
      </Modal>}
      {resultGift && <Modal key="gift-result" onClose={()=>setResultGift(null)}>
        <div className="result-modal">
          <div className="result-label"><Sparkles size={16}/> Результат открытия</div>
          <div className="result-art"><GiftImage gift={resultGift}/></div>
          <h2>{resultGift.name}</h2>
          <div className={`rarity ${rarityClass(resultGift.rarity)}`}>{resultGift.rarity}</div>
          <StarPrice value={resultGift.price_stars}/>
          <div className="result-actions">
            <Button onClick={()=>setResultGift(null)}>Забрать</Button>
            {lastWonInventoryUid&&<Button kind="ghost" onClick={()=>{setResultGift(null);setUpgradeInitialUid(lastWonInventoryUid);go("upgrade");}}><TrendingUp size={16}/> Улучшить</Button>}
            {lastWonInventoryUid&&<Button kind="ghost" onClick={()=>{const uid=lastWonInventoryUid;setResultGift(null);sellInventory(uid);}}>Продать за {fmt(resultGift.price_stars)} ⭐</Button>}
          </div>
        </div>
      </Modal>}
      {resultStars!==null && <Modal key="stars-result" onClose={()=>setResultStars(null)}>
        <div className="result-modal star-result-modal">
          <div className="result-label"><Sparkles size={16}/> Результат открытия</div>
          <div className={`star-prize-visual result-star-visual ${starTier(resultStars)}`}><CurrencyIcon/><b>{fmt(resultStars)}</b></div>
          <h2>Тебе выпало {fmt(resultStars)} звёзд</h2>
          <p className="modal-hint">Звёзды уже зачислены на баланс</p>
          <Button onClick={()=>setResultStars(null)}>Отлично</Button>
        </div>
      </Modal>}
      {batchResults && <Modal key="batch-result" onClose={()=>{if(!actionLock.current)setBatchResults(null);}}>
        <div className="result-modal batch-result-modal">
          <div className="result-label"><Sparkles size={16}/> Результаты открытия</div>
          <h2>Выпало подарков: {batchResults.length}</h2>
          <div className="batch-result-grid">
            {batchResults.map((prize,index)=>{
              const gift=byId.get(prize.gift_id);
              const value=isStarPrize(prize)?starPrizeAmount(prize):(gift?.price_stars||0);
              return <div className="batch-result-item" key={`${prize.gift_id}-${index}`}>
                <div className="batch-result-art">{isStarPrize(prize)?<PrizeVisual prize={prize}/>:gift?<GiftImage gift={gift}/>:<Package/>}</div>
                <b>{prizeName(prize,byId)}</b>
                <StarPrice value={value}/>
              </div>;
            })}
          </div>
          <p className="modal-hint">Выигрыши добавлены в баланс и инвентарь</p>
          <div className="batch-sale-actions">
            {batchSaleTotal>0&&<Button kind="white" disabled={actionBusy} onClick={sellBatchResults}>{actionBusy?"Продажа…":`Продать всё за ${fmt(batchSaleTotal)} ⭐`}</Button>}
            <Button disabled={actionBusy} onClick={()=>setBatchResults(null)}>Забрать</Button>
          </div>
        </div>
      </Modal>}

      {freeCaseModalOpen && <Modal key="free-case-tasks" onClose={()=>setFreeCaseModalOpen(false)}>
        <div className="free-case-task-modal">
          <div className="free-case-task-heading">
            <h2>Подписка на канал</h2>
            <p>Подпишитесь и подтвердите подписку</p>
          </div>
          <div className="free-case-task-list">
            <button type="button" className="free-case-task-row" onClick={openFreeCaseChannel}>
              <span className="free-case-task-icon channel"><Bot size={21} fill="currentColor" strokeWidth={1.6}/></span>
              <span className="free-case-task-copy"><b>Подпишитесь на канал</b><small>И вернитесь сюда</small></span>
              {freeCaseTaskCheck && <span className={`free-case-task-status ${freeCaseTaskCheck.channel?"ok":"bad"}`}>{freeCaseTaskCheck.channel?<Check size={13}/>:<X size={13}/>}</span>}
              {!freeCaseTaskCheck && <ChevronRight className="free-case-task-arrow" size={19}/>}
            </button>
          </div>
          <Button kind="white" disabled={freeCaseChecking} onClick={verifyFreeCaseTasks}>{freeCaseChecking?"Проверяем…":"Проверить подписку"}</Button>
        </div>
      </Modal>}
      {topupOpen && <Modal key="topup" title="Пополнить баланс" className="topup-sheet" onClose={closeTopup}>
        <div className="topup-modal">
          <div className="modal-heading"><Wallet/> Пополнить баланс</div>
          <div className="payment-tabs payment-tabs-three">
            <button type="button" aria-pressed={topupMethod==="gram"} className={topupMethod==="gram"?"selected":""} onClick={()=>choosePaymentMethod("gram")}><CurrencyIcon kind="gram"/> TON</button>
            <button type="button" aria-pressed={topupMethod==="stars"} className={topupMethod==="stars"?"selected":""} onClick={()=>choosePaymentMethod("stars")}><CurrencyIcon/> Stars</button>
            <button type="button" aria-pressed={topupMethod==="gift"} className={topupMethod==="gift"?"selected":""} onClick={()=>choosePaymentMethod("gift")}><Gift size={16}/> NFT</button>
          </div>
          <div className="payment-panel" key={topupMethod} data-payment-method={topupMethod}>
          {topupMethod==="stars" && <>
            <label htmlFor="stars-amount">Сумма пополнения</label>
            <div className="topup-amount-display editable-amount"><input id="stars-amount" inputMode="numeric" type="text" maxLength={7} style={{width:`min(calc(100% - 38px), ${Math.max(1.7,topupAmount.length+.5)}ch)`}} value={topupAmount} onChange={e=>setTopupAmount(e.target.value.replace(/[^0-9]/g,""))}/><CurrencyIcon/></div>
            <div className="quick-amounts">{[100,500,1000,5000].map(x=><button key={x} onClick={()=>setTopupAmount(String(x))}>+{fmt(x)} ⭐</button>)}</div>
            <Button disabled={actionBusy} onClick={topup}>{actionBusy?"Создаём счёт…":"Оплатить звёздами"}</Button>
            <p className="modal-hint">Оплата проходит через официальный счёт Telegram Stars.</p>
          </>}
          {topupMethod==="gram" && <div className="gram-deposit-flow">
            <div className={`deposit-status ${gramReady?"is-ready":""}`}><span className="deposit-status-dot"/>{tonDepositStatus(gramInfo,gramFailed,gramReady,adminAllowed)}</div>
            <label htmlFor="ton-amount">Сумма перевода · TON</label>
            <div className="topup-amount-display editable-amount"><input id="ton-amount" inputMode="decimal" type="text" maxLength={18} style={{width:`min(calc(100% - 38px), ${Math.max(4.5,gramAmount.length+.5)}ch)`}} value={gramAmount} onChange={e=>setGramAmount(e.target.value)} placeholder="0.00"/><CurrencyIcon kind="gram"/></div>
            <div className="quick-amounts">{[1,5,10,100].map(x=><button type="button" className={gramAmount===String(x)?"chosen":""} key={x} onClick={()=>setGramAmount(String(x))}>{x} TON</button>)}</div>
            {gramInfo?.stars_per_gram&&<div className="deposit-estimate"><span>К зачислению</span><strong><CurrencyIcon/>{gramEstimate===null?"—":fmt(gramEstimate)}</strong><small>1 TON = {fmt(gramInfo.stars_per_gram)} Stars · округление вниз</small></div>}
            <div className="deposit-copy-row"><span><small>Кошелёк получателя</small><b>{gramWallet||"—"}</b></span><button aria-label="Копировать адрес кошелька" disabled={!gramReady} onClick={()=>copyText(gramWallet,"Адрес кошелька")}><Copy size={17}/></button></div>
            <div className="deposit-copy-row"><span><small>Ваш персональный memo</small><b>{gramMemo||"—"}</b></span><button aria-label="Копировать memo" disabled={!gramReady} onClick={()=>copyText(gramMemo,"Мемо-код")}><Copy size={17}/></button></div>
            <Button disabled={!gramReady||gramFailed||gramEstimate===null||gramEstimate<1} onClick={openGramTopup}><Wallet size={17}/> Открыть Tonkeeper</Button>
            <p className="modal-hint">Только нативный TON в основной сети. Не меняйте memo: он привязан к вашему аккаунту. Без него перевод не зачислится автоматически.</p>
            {!!gramInfo?.history.length&&<details className="deposit-history"><summary>Последние переводы</summary>{gramInfo.history.map(row=><div key={row.tx_hash} className="deposit-history-row"><span className="notice-symbol"><CurrencyIcon/></span><div><b>{row.status==="credited"?`+${fmt(row.stars)} Stars`:"Требуется проверка"}</b><small>{prettyDate(new Date(row.tx_time*1000).toISOString())}</small></div><span className={row.status==="credited"?"credited":"review"}>{row.status==="credited"?"Зачислено":"Проверка"}</span></div>)}</details>}
          </div>}
          {topupMethod==="gift" && <div className="gift-deposit-flow">
            <div className="deposit-accepted-card">
              <div className="deposit-gift-models">{["durovsglasses-1","astralshard-1","heroichelmet-1"].map(id=>{const gift=byId.get(id);return gift?<GiftImage key={id} gift={gift}/>:null;})}</div>
              <div><b>NFT-подарки Telegram</b><strong>Принимаем по текущей рыночной стоимости</strong></div>
              <CheckCircle2 size={22}/>
            </div>
            <div className="deposit-rejected-card"><div className="deposit-gift-models muted-gifts"><span className="tgs-sticker" role="img" aria-label="Букет">💐</span><span className="tgs-sticker" role="img" aria-label="Бант">🎀</span><span className="tgs-sticker" role="img" aria-label="Медвежонок">🧸</span></div><div><b>Обычные подарки</b><strong>Не принимаются для пополнения</strong></div><XCircle size={22}/></div>
            <div className="deposit-steps">
              <div><b>1</b><span>Отправьте NFT-подарок в чат <strong>@cloudegift</strong></span></div>
              <div><b>2</b><span>Мы проверим модель и рыночную стоимость</span></div>
              <div><b>3</b><span>После проверки начислим звёзды на ваш баланс</span></div>
            </div>
            <Button onClick={()=>{saveUiSession(page,"gift",true);openTelegramUrl("https://t.me/cloudegift");}}> <Gift size={17}/> Отправить NFT</Button>
            <p className="modal-hint">Кнопка откроет личный чат CloudeGift. Обычные подарки и подарки без возможности проверки не принимаются.</p>
          </div>}
          </div>
          <details className="payment-promo"><summary>У меня есть промокод</summary><form onSubmit={event=>{event.preventDefault();redeemPromo();}}><input aria-label="Промокод" placeholder="Введите код" value={promo} onChange={e=>setPromo(e.target.value)}/><button disabled={actionBusy||!promo.trim()} type="submit">Применить</button></form></details>
        </div>
      </Modal>}
      {withdrawOpen && <Modal key="withdraw" onClose={()=>setWithdrawOpen(false)}>
        <div className="withdraw-modal">
          <div className="modal-heading"><ArrowDownToLine/> {withdrawType==="stars"?"Заявка на вывод звёзд":"Заявка на вывод NFT"}</div>
          {withdrawType==="stars" ? <>
            <label>Сумма вывода</label>
            <input className="amount-input" type="number" min="1500" max={balance} value={withdrawAmount} onChange={e=>setWithdrawAmount(e.target.value)}/>
            <div className="withdraw-available">Минимум: 1 500 ⭐ · Доступно: {fmt(balance)} ⭐</div>
          </> : <>
            <div className="withdraw-available">Для заявки выбери минимум 2 NFT. Выбрано: {withdrawInventoryUids.length}</div>
            <div className="withdraw-nft-picker">{inventory.map(item=>{const gift=byId.get(item.giftId);if(!gift)return null;const checked=withdrawInventoryUids.includes(item.uid);return <button type="button" key={item.uid} className={checked?"selected":""} onClick={()=>setWithdrawInventoryUids(old=>checked?old.filter(x=>x!==item.uid):[...old,item.uid])}><GiftImage gift={gift}/><span>{gift.name}</span><small>{checked?"Выбрано":"Выбрать"}</small></button>;})}</div>
          </>}
          <label>{withdrawType==="stars"?"TON-адрес или контакт для связи":"Telegram username получателя"}</label>
          <input className="amount-input" value={withdrawDestination} onChange={e=>setWithdrawDestination(e.target.value)} placeholder={withdrawType==="stars"?"UQ... или @username":"@username"}/>
          <Button disabled={actionBusy} onClick={submitWithdrawal}>{actionBusy?"Отправляем…":"Отправить заявку"}</Button>
          <p className="modal-hint">Минимум для вывода — 1 500 ⭐ или 2 NFT. Заявку проверяет администратор. Срок не фиксирован. Статус — в разделе «Мои заявки».</p><details className="withdraw-history"><summary>Мои заявки · {withdrawals.length}</summary>{withdrawals.length?withdrawals.map(w=><div className="account-withdrawal" key={w.id}><ArrowUpRight size={18}/><div className="account-withdrawal-copy"><b>{w.asset_type==="stars"?`${fmt(w.amount||0)} Stars`:w.gift_name||"NFT-подарки"}</b><time>{prettyDate(w.submitted_at)}</time></div><span className={`account-status status-${w.status}`}>{{pending:"Ожидает",processing:"В обработке",paid:"Выполнен",rejected:"Отклонён"}[w.status]||w.status}</span></div>):<p className="modal-hint">Заявок пока нет</p>}</details>
        </div>
      </Modal>}
    </AnimatePresence>
    <AnimatePresence>{toast&&<NoticeView key={toast.id} notice={toast} onClose={()=>setToast(null)}/>}</AnimatePresence>
  </div>
  </MotionConfig></CatalogContext.Provider>;
}

function IntroSplash({onDone,loop}:{onDone:()=>void;loop:boolean}) {
  const fillRect=useRef<SVGRectElement|null>(null);
  // SVG coordinates, not CSS clip-path; keep the two paths perfectly aligned.
  const reduced=useReducedMotion();
  useEffect(()=>{
    const rect=fillRect.current;
    if(!rect)return;
    const H=95.14;
    const paint=(fraction:number)=>{
      const height=H*Math.max(0,Math.min(1,fraction));
      rect.setAttribute("y",String(H-height));
      rect.setAttribute("height",String(height));
    };
    if(loop){paint(1);return;}
    paint(0);
    // Even on a fast connection the fill must finish before the menu opens.
    // Cap large time jumps after backgrounding so no visible stage is skipped.
    const delay=reduced?60:120,duration=reduced?750:1550,hold=220;
    let elapsed=0,previous:number|null=null,frame=0,cancelled=false;
    const step=(now:number)=>{
      if(cancelled)return;
      if(previous!==null && !document.hidden)elapsed+=Math.min(50,Math.max(0,now-previous));
      previous=now;
      const progress=Math.max(0,Math.min(1,(elapsed-delay)/duration));
      paint(progress);
      if(elapsed>=delay+duration+hold){onDone();return;}
      frame=requestAnimationFrame(step);
    };
    frame=requestAnimationFrame(step);
    return()=>{cancelled=true;cancelAnimationFrame(frame);};
  },[onDone,loop,reduced]);
  const outline="M26.25 91.14Q16.3 91.14 10.65 84.07Q5.0 77.01 5.0 65.37Q5.0 57.34 6.64 49.21Q8.28 41.07 11.39 33.67Q14.49 26.26 18.9 20.5Q23.31 14.74 29.02 11.4Q34.72 8.07 41.5 8.07Q46.48 8.07 51.68 9.88Q56.87 11.69 60.38 14.51L51.9 28.75Q46.7 24.57 42.3 24.57Q38.68 24.57 35.91 27.68Q33.14 30.78 31.05 35.7Q28.96 40.62 27.66 46.1Q26.36 51.58 25.68 56.5Q25.0 61.41 25.0 64.35Q25.0 69.78 26.59 72.09Q28.17 74.41 31.45 74.41Q34.61 74.41 38.06 73.17Q41.5 71.92 45.01 70.11L44.89 86.84Q40.71 88.99 35.85 90.06Q30.99 91.14 26.25 91.14ZM52.24 89.89 70.55 4.0H88.63L70.44 89.89ZM103.32 91.02Q94.06 91.02 88.91 85.26Q83.77 79.49 83.77 69.55Q83.77 64.69 84.79 58.87Q85.81 53.05 88.01 47.29Q90.21 41.52 93.83 36.77Q97.45 32.03 102.48 29.15Q107.51 26.26 114.29 26.26Q123.33 26.26 128.36 32.14Q133.39 38.02 133.39 47.74Q133.39 52.94 132.31 58.87Q131.24 64.8 128.98 70.51Q126.72 76.22 123.22 80.85Q119.71 85.48 114.74 88.25Q109.77 91.02 103.32 91.02ZM105.47 75.77Q107.62 75.77 109.37 72.71Q111.12 69.66 112.42 65.14Q113.72 60.62 114.46 55.87Q115.19 51.13 115.19 47.74Q115.19 41.52 111.8 41.52Q109.65 41.52 107.84 44.57Q106.04 47.62 104.68 52.2Q103.32 56.78 102.65 61.53Q101.97 66.27 101.97 69.66Q101.97 75.77 105.47 75.77ZM150.57 91.02Q144.01 91.02 140.62 87.07Q137.23 83.11 137.23 76.44Q137.23 74.52 137.51 72.09Q137.79 69.66 138.25 67.18L146.61 27.39H164.69L157.46 62.09Q157.01 64.58 156.67 66.89Q156.33 69.21 156.33 70.79Q156.33 74.75 159.04 74.75Q161.75 74.75 163.56 70.28Q165.37 65.82 166.73 59.49L173.62 27.39H191.7L178.48 89.89H164.01L164.24 82.66H163.9Q161.19 86.5 157.85 88.76Q154.52 91.02 150.57 91.02ZM204.02 91.02Q198.14 91.02 194.75 85.99Q191.36 80.96 191.36 72.37Q191.36 67.85 192.27 61.86Q193.17 55.87 195.04 49.66Q196.9 43.44 199.73 38.13Q202.55 32.82 206.28 29.54Q210.01 26.26 214.65 26.26Q218.49 26.26 221.77 27.85Q225.04 29.43 226.85 33.38H227.19Q227.53 30.11 227.87 27.51Q228.21 24.91 228.55 23.44L232.73 4.0H250.81L232.5 89.89H217.81L217.36 83.45H216.91Q213.74 87.07 211.03 89.04Q208.32 91.02 204.02 91.02ZM212.27 75.77Q214.65 75.77 216.57 72.71Q218.49 69.66 219.84 65.09Q221.2 60.51 221.93 55.82Q222.67 51.13 222.67 47.96Q222.67 41.97 219.51 41.97Q217.7 41.97 216.17 44.29Q214.65 46.61 213.52 50.11Q212.39 53.61 211.59 57.51Q210.8 61.41 210.41 64.69Q210.01 67.97 210.01 69.55Q210.01 75.77 212.27 75.77ZM266.18 91.02Q256.8 91.02 251.38 85.43Q245.95 79.83 245.95 70.11Q245.95 62.77 247.7 55.14Q249.45 47.51 253.18 40.96Q256.91 34.4 262.9 30.39Q268.89 26.38 277.37 26.38Q285.17 26.38 290.08 30.73Q295.0 35.08 295.0 42.43Q295.0 50.0 291.21 54.91Q287.43 59.83 280.7 62.15Q273.98 64.46 265.16 64.46H264.03Q263.69 66.27 263.69 68.19Q263.69 72.71 265.39 74.58Q267.08 76.44 270.48 76.44Q274.43 76.44 277.77 75.48Q281.1 74.52 285.62 71.92V85.37Q280.65 88.65 275.84 89.84Q271.04 91.02 266.18 91.02ZM266.97 51.58Q273.98 51.58 276.24 49.55Q278.5 47.51 278.5 44.35Q278.5 42.65 277.37 41.58Q276.24 40.5 274.66 40.5Q272.51 40.5 270.42 43.1Q268.33 45.7 266.75 51.58Z";
  return <div className="intro-splash cloude-intro" role="status" aria-label="Загрузка Cloude Case">
    <div className="cloude-intro-word" aria-hidden="true">
      <svg viewBox="0 0 300 95.14" xmlns="http://www.w3.org/2000/svg">
        <defs><clipPath id="cloude-intro-reveal" clipPathUnits="userSpaceOnUse"><rect ref={fillRect} x="0" y="95.14" width="300" height="0"/></clipPath></defs>
        <path className="cloude-intro-base" d={outline}/>
        <path className="cloude-intro-fill" d={outline} clipPath="url(#cloude-intro-reveal)"/>
      </svg>
    </div>
  </div>;
}

function LiveFeed({items}:{items:any[]}) {
  const prizes=items.filter((item:any)=>Number(item.star_reward)>0 || !!item.gift_image);
  return <div className="live-feed live-feed-prizes" aria-label="LIVE — последние выигрыши">
    <div className="live-feed-label"><span className="live-dot"/>LIVE</div>
    <div className="live-feed-content">
      {prizes.slice(0,12).map((item:any)=>item.star_reward
        ? <motion.div className="live-prize live-prize-stars" key={item.id}
            initial={{opacity:0,x:12,scale:.9}} animate={{opacity:1,x:0,scale:1}}
            transition={{duration:.22,ease:"easeOut"}}>
            <CurrencyIcon/><b>{fmt(item.star_reward)}</b>
          </motion.div>
        : <motion.div className="live-prize live-prize-gift" key={item.id}
            initial={{opacity:0,x:12,scale:.88}} animate={{opacity:1,x:0,scale:1}}
            transition={{duration:.22,ease:"easeOut"}}>
            <img src={`/${String(item.gift_image)}`} alt="" loading="lazy"/>
          </motion.div>
      )}
    </div>
  </div>;
}

function MenuCaseIcon() {
  const {byId}=React.useContext(CatalogContext);
  const cat=byId.get("scaredcat-1");
  const peach=byId.get("preciouspeach-1");
  return <div className="menu-case-icon" aria-hidden="true">
    {cat&&<GiftImage gift={cat} className="menu-case-gift menu-case-cat"/>}
    {peach&&<GiftImage gift={peach} className="menu-case-gift menu-case-peach"/>}
  </div>;
}
function MenuCrashIcon() {
  return <div className="menu-crash-icon" aria-hidden="true"><Cloud size={62} strokeWidth={1.7}/><Plane size={34} strokeWidth={1.9}/></div>;
}
// Decorative menu media only. Opening a card always uses the existing route.
function LiveHomeCard({asset,title,onClick,soon=false}:{asset:string;title:string;onClick?:()=>void;soon?:boolean}){
  const videoRef=useRef<HTMLVideoElement>(null);
  const reduced=useReducedMotion();
  const [playing,setPlaying]=useState(false);
  const base=`/assets/menu-live/${asset}`;
  const version=asset==="tasks"?"?v=14":"";
  useEffect(()=>{
    const video=videoRef.current;
    if(!video||reduced)return;
    let inView=false, active=true;
    const sync=()=>{
      if(!active)return;
      if(!inView||document.hidden){video.pause();return;}
      video.muted=true;video.defaultMuted=true;
      const p=video.play();if(p)p.catch(()=>{});
    };
    const observer=typeof IntersectionObserver!=="undefined"?new IntersectionObserver(entries=>{inView=entries[0]?.isIntersecting??false;sync();},{threshold:.1}):null;
    if(observer)observer.observe(video);else{inView=true;sync();}
    document.addEventListener("visibilitychange",sync);
    return()=>{active=false;observer?.disconnect();document.removeEventListener("visibilitychange",sync);video.pause();};
  },[asset,reduced]);
  return <button type="button" className={`home-live-card home-live-${asset}`} onClick={onClick} disabled={soon} aria-label={soon?`${title} — скоро`:title}>
    <img className="home-live-poster" src={`${base}.webp${version}`} alt="" decoding="async"/>
    {!reduced&&<video ref={videoRef} className={playing?"home-live-media is-playing":"home-live-media"} src={`${base}.mp4${version}`} poster={`${base}.webp${version}`} muted loop playsInline preload="none" aria-hidden="true" disablePictureInPicture onPlaying={()=>setPlaying(true)} onError={()=>setPlaying(false)}/>}
    {soon&&<span className="home-live-soon">Скоро</span>}
  </button>;
}
function GamesHome({onOpen}:{onOpen:(p:Page)=>void;onToast:(s:string)=>void}) {
  return <div className="page-stack home-games home-live-menu" aria-label="Игры">
    <div className="home-live-grid">
      <LiveHomeCard asset="cases" title="Кейсы" onClick={()=>onOpen("cases")}/>
      <LiveHomeCard asset="tasks" title="Бесплатно" onClick={()=>onOpen("free-case")}/>
      <LiveHomeCard asset="mines" title="Мины" onClick={()=>onOpen("mines")}/>
      <LiveHomeCard asset="upgrade" title="Апгрейд" onClick={()=>onOpen("upgrade")}/>
      <LiveHomeCard asset="craft" title="Крафт" soon/>
      <LiveHomeCard asset="slots" title="Слоты" onClick={()=>onOpen("slots")}/>
    </div>
  </div>;
}


type SlotsSpinResult = { won:boolean; gift:GiftItem|null; gift_id:string|null; inventory_id:number|null; balance:number; bet:number; roll:number; win_probability:number };

// The promise resolves only after the final transform has had a chance to paint.
// A suspended WebView cannot reveal the result while requestAnimationFrame is paused.
function animatePainted(duration:number, draw:(elapsed:number)=>void):Promise<void>{
  return new Promise(resolve=>{
    let started:number|undefined;
    const frame=(now:number)=>{
      if(started===undefined)started=now;
      const elapsed=Math.min(duration,now-started);
      draw(elapsed);
      if(elapsed<duration)requestAnimationFrame(frame);
      else requestAnimationFrame(()=>resolve());
    };
    requestAnimationFrame(frame);
  });
}
const slotRandom=(pool:GiftItem[])=>pool[Math.floor(Math.random()*pool.length)];
const slotFive=(pool:GiftItem[])=>Array.from({length:5},()=>slotRandom(pool));
function SlotsScreen({balance,setBalance,token,onToast,onPrize,onBusy}:{balance:number;setBalance:React.Dispatch<React.SetStateAction<number>>;token:string;onToast:(s:string)=>void;onPrize:(giftId:string,uid:string)=>string;onBusy:(busy:boolean)=>void}) {
  const {gifts}=React.useContext(CatalogContext);
  const pool=useMemo(()=>gifts.filter(g=>g.image_status!=="star"),[gifts]);
  const reduced=useReducedMotion();
  const [bet,setBet]=useState(25);
  const [busy,setBusy]=useState(false);
  const spinLock=useRef(false);
  const [spinning,setSpinning]=useState(false);
  const [columns,setColumns]=useState<GiftItem[][]>(()=>Array.from({length:5},()=>slotFive(pool)));
  const [result,setResult]=useState<SlotsSpinResult|null>(null);
  const trackRefs=useRef<Array<HTMLDivElement|null>>([]);
  const finalBoard=useRef(columns);
  const job=useRef<{response:SlotsSpinResult;final:GiftItem[][];duration:number}|null>(null);
  React.useLayoutEffect(()=>{trackRefs.current.forEach(node=>{if(node)node.style.transform="translate3d(0,0,0)";});},[columns]);
  useEffect(()=>{
    const current=job.current;
    if(!current)return;
    job.current=null;
    const lengths=columns.map(items=>items.length);
    const finish=async()=>{
      try{
        await animatePainted(current.duration,elapsed=>{
          lengths.forEach((length,i)=>{
            const progress=current.duration===0?1:Math.min(1,elapsed/(current.duration-160*(4-i)));
            const eased=1-Math.pow(1-progress,3.8);
            const y=-(length-5)/length*100*eased;
            const node=trackRefs.current[i];if(node)node.style.transform=`translate3d(0,${y}%,0)`;
          });
        });
        if(current.response.won&&current.response.gift&&current.response.inventory_id){onPrize(current.response.gift.id,String(current.response.inventory_id));}
        setResult(current.response);tap();
      }catch(error:any){onToast("Не удалось показать результат: "+error.message);}
      finally{
        finalBoard.current=current.final;
        // Collapse the tracks to the final five cells without changing the visible board.
        setColumns(current.final);setSpinning(false);setBusy(false);spinLock.current=false;onBusy(false);
      }
    };
    void finish();
  },[columns]);
  const changeBet=(delta:number)=>setBet(current=>Math.max(25,Math.min(1_000_000,balance,current+delta)));
  const spin=async()=>{
    if(spinLock.current)return;
    if(!token){onToast("Открой Mini App через Telegram");return;}
    if(!Number.isInteger(bet)||bet<25||bet>balance){onToast("Ставка минимум 25 ⭐ и не больше баланса");return;}
    if(pool.length<3){onToast("Каталог подарков недоступен");return;}
    spinLock.current=true;onBusy(true);setBusy(true);setResult(null);tap();
    try{
      const response=await api<SlotsSpinResult>("/api/slots/spin",{bet});
      setBalance(response.balance);
      if(response.won&&(!response.gift||!response.inventory_id))throw new Error("Сервер не вернул выигранный подарок");
      const final=Array.from({length:5},()=>slotFive(pool));
      if(response.won&&response.gift){for(let i=1;i<=3;i++)final[i][2]=response.gift;}
      else{
        // A losing response must never display a matching active line.
        const distinct=pool.filter(g=>g.id!==final[1][2].id);
        final[2][2]=slotRandom(distinct);
      }
      const tracks=final.map((items,i)=>[...finalBoard.current[i],...Array.from({length:10+i*3},()=>slotRandom(pool)),...items]);
      job.current={response,final,duration:reduced?0:2800};setSpinning(true);setColumns(tracks);
    }catch(error:any){spinLock.current=false;onBusy(false);setBusy(false);onToast("Не удалось запустить слоты: "+error.message);}
  };
  return <div className="page-stack slots-page slots-five-page">
    <div className="page-title"><h1>Слоты</h1></div>
    <section className="slot5-machine" aria-label="Поле из 25 символов">
      <div className="slot5-top"><span><CurrencyIcon/><AnimatedBalance value={result?.won&&result.gift?result.gift.price_stars:0}/></span><small>{result?.won?"Подарок":spinning?"Вращение":"Выигрыш"}</small></div>
      <div className={`slot5-board ${spinning?"is-spinning":""} ${result?.won?"is-win":""}`}>
        {columns.map((items,column)=><div className="slot5-column" key={column}>
          <div className="slot5-track" ref={node=>{trackRefs.current[column]=node;}}>
            {items.map((gift,index)=><div className="slot5-cell" key={index}><div className="slot5-tile">{gift.image?<img src={imageSrc(gift)} alt="" decoding="async"/>:<GiftImage gift={gift}/>}</div></div>)}
          </div>
        </div>)}
        {!spinning&&<div className="slot5-active-line" aria-hidden="true"><i/><i/><i/></div>}
      </div>
      <p className="slot5-rule">Зачётная линия: три выделенные ячейки</p>
    </section>
    <div className="slot5-feedback" aria-live="polite">{result?result.won&&result.gift?<><GiftImage gift={result.gift}/><span><b>{result.gift.name}</b><small>Подарок в инвентаре</small></span><StarPrice value={result.gift.price_stars}/></>:<span>Без выигрыша</span>:<span>{busy?"Ожидание результата…":"Три одинаковых подарка на линии"}</span>}</div>
    <section className="slot5-controls">
      <div className="slot5-bet"><label><CurrencyIcon/><input aria-label="Ставка в Stars" type="number" min="25" max={Math.max(25,balance)} step="25" value={bet} disabled={busy} onChange={event=>setBet(Math.max(25,Math.min(1_000_000,Math.floor(Number(event.target.value)||25))))}/></label>
        <button type="button" aria-label="Уменьшить ставку" disabled={busy||bet<=25} onClick={()=>changeBet(-25)}><Minus size={19}/></button><button type="button" aria-label="Увеличить ставку" disabled={busy||bet>=balance||bet>=1_000_000} onClick={()=>changeBet(25)}><Plus size={19}/></button></div>
      <button type="button" className="slot5-spin" onClick={spin} disabled={busy||balance<bet||pool.length<3}>{busy?<><span className="slots-spinner"/>{spinning?"Крутится…":"Запуск…"}</>:"Крутить"}</button>
      {balance<bet&&<small className="slot5-hint">Недостаточно звёзд</small>}
    </section>
  </div>;
}

function FreeCasesScreen({onChoose}:{onChoose:(c:CaseItem)=>void}) {
  const {gifts}=React.useContext(CatalogContext);
  const freeCaseGifts = gifts
    .filter(g => g.price_stars >= 800 && g.image_status !== "star")
    .sort((a,b) => b.price_stars-a.price_stars);
  const freeCaseStarAmounts = [2,5,10,25,50,100,250,500,700];
  const freeCase: CaseItem = {
    id: "free-case",
    name: "Бесплатный кейс",
    price_stars: 0,
    category: "nft",
    theme: "mythic",
    description: "Бесплатное открытие",
    banner: "assets/banners/free-case.png",
    items: [
      ...freeCaseStarAmounts.map(amount => ({gift_id:`stars-${amount}`,weight_bp:0})),
      ...freeCaseGifts.map(g => ({gift_id:g.id,weight_bp:0}))
    ]
  };
  return <div className="page-stack">
    <div className="page-title"><h1>Бесплатный кейс</h1><p>Одно открытие в 24 часа после подписки на канал</p></div>
    <div className="case-grid">
      <CaseCard c={freeCase} onClick={()=>onChoose(freeCase)}/>
    </div>
  </div>;
}

function CasesScreen({onChoose}:{onChoose:(c:CaseItem)=>void}) {
  const {cases}=React.useContext(CatalogContext);
  return <div className="page-stack">
    <div className="page-title"><h1>Кейсы</h1><p>Подарки и Stars в каждом кейсе</p></div>
    <div className="case-grid live-case-grid">{cases.map(c=><CaseCard key={c.id} c={c} onClick={()=>onChoose(c)}/>)}</div>
  </div>;
}
// Decorative artwork only; every NFT shown comes from the actual case catalog.
const caseArt: Record<string,{colors:string[];gifts:string[]}> = {
  cloud:{colors:["#d9f0ff","#6dccff","#168de0","#1767b8","#168be8"],gifts:["astralshard-1","genielamp-1","iongem-1","moonpendant-1"]},
  winter:{colors:["#e1fbff","#7ee5ee","#28b7ce","#168398","#21b6cf"],gifts:["santahat-1","jinglebells-1","snowmittens-1","snowglobe-1"]},
  halloween:{colors:["#fff0c8","#ffb45c","#f47929","#c54c17","#f4812b"],gifts:["madpumpkin-1","electricskull-1","witchhat-1","scaredcat-1"]},
  spring:{colors:["#e2ffed","#85dfb3","#38b785","#20825c","#35bd88"],gifts:["eternalrose-1","cloverpin-1","lushbouquet-1","rarebird-1"]},
  summer:{colors:["#fff7cd","#ffe47b","#e9b42a","#af7a14","#e9c32f"],gifts:["poolfloat-1","jollychimp-1","vicecream-1","perfumebottle-1"]},
  love:{colors:["#ffe1ec","#ff9cbd","#e54b83","#ac2b5b","#e7528a"],gifts:["eternalrose-1","diamondring-1","cupidcharm-1","trappedheart-1"]},
  techno:{colors:["#dee8ff","#91aaff","#526ede","#3846a7","#5c78eb"],gifts:["recordplayer-1","tamagadget-1","lightsword-1","durovsglasses-1"]},
  vip:{colors:["#fff3c9","#f2ca73","#c79435","#92601d","#d5a448"],gifts:["gemsignet-1","diamondring-1","lootbag-1","preciouspeach-1"]},
  mythic:{colors:["#f3e5ff","#c6a0f4","#965ed5","#6741a4","#a06bed"],gifts:["astralshard-1","magicpotion-1","heroichelmet-1","mythmask-1"]},
  durov:{colors:["#e6ffd5","#a5e45a","#5dbb24","#328b23","#56ba2d"],gifts:["swisswatch-1","durovsglasses-1","lootbag-1","durovscap-1"]},
};
// Alpha bounds from original catalog PNGs; no model redrawing or changed gift data.
const caseModelBounds: Record<string,number[]> = {"assets/gifts/durovscap-1/model.png":[512,512,32,94,441,319],"assets/gifts/preciouspeach-1/model.png":[512,512,71,37,365,448],"assets/gifts/scaredcat-1/model.png":[512,512,7,3,505,506],"assets/gifts/heroichelmet-1/model.png":[512,512,82,21,365,469],"assets/gifts/astralshard-1/model.png":[512,512,1,1,511,511],"assets/gifts/lootbag-1/model.png":[512,512,26,10,460,492],"assets/gifts/nailbracelet-1/model.png":[512,512,38,41,430,435],"assets/gifts/westsidesign-1/model.png":[512,512,78,17,320,478],"assets/gifts/durovsglasses-1/model.png":[512,512,31,59,443,390],"assets/gifts/mightyarm-1/model.png":[512,512,30,9,419,491],"assets/gifts/perfumebottle-1/model.png":[512,512,125,24,262,461],"assets/gifts/lowrider-1/model.png":[512,512,1,3,510,504],"assets/gifts/iongem-1/model.png":[512,512,20,24,463,478],"assets/gifts/artisanbrick-1/model.png":[512,512,1,90,511,422],"assets/gifts/minioscar-1/model.png":[512,512,166,21,187,462],"assets/gifts/gemsignet-1/model.png":[512,512,69,28,378,460],"assets/gifts/swisswatch-1/model.png":[512,512,121,15,303,484],"assets/gifts/magicpotion-1/model.png":[512,512,13,2,484,504],"assets/gifts/kissedfrog-1/model.png":[512,512,3,76,506,393],"assets/gifts/sharptongue-1/model.png":[512,512,1,56,510,400],"assets/gifts/bondedring-1/model.png":[512,512,48,25,418,473],"assets/gifts/vintagecigar-1/model.png":[512,512,2,19,497,390],"assets/gifts/voodoodoll-1/model.png":[512,512,5,20,496,480],"assets/gifts/nekohelmet-1/model.png":[512,512,64,25,384,462],"assets/gifts/diamondring-1/model.png":[512,512,72,6,371,498],"assets/gifts/signetring-1/model.png":[512,512,39,65,435,372],"assets/gifts/toybear-1/model.png":[512,512,19,5,476,502],"assets/gifts/genielamp-1/model.png":[512,512,2,31,498,430],"assets/gifts/electricskull-1/model.png":[512,512,19,58,461,428],"assets/gifts/eternalrose-1/model.png":[512,512,111,2,291,507],"assets/gifts/rarebird-1/model.png":[512,512,17,5,478,499],"assets/gifts/khabibspapakha-1/model.png":[512,512,48,76,407,419],"assets/gifts/blingbinky-1/model.png":[512,512,71,40,380,433],"assets/gifts/cupidcharm-1/model.png":[512,512,0,5,508,503],"assets/gifts/skystilettos-1/model.png":[512,512,48,70,461,402],"assets/gifts/ufcstrike-1/model.png":[512,512,116,15,295,493],"assets/gifts/trappedheart-1/model.png":[512,512,0,0,512,504],"assets/gifts/ionicdryer-1/model.png":[512,512,28,27,460,461],"assets/gifts/snoopcigar-1/model.png":[512,512,7,0,498,438],"assets/gifts/lovepotion-1/model.png":[512,512,63,21,385,465],"assets/gifts/luckylocket-1/model.png":[512,512,12,48,480,459],"assets/gifts/recordplayer-1/model.png":[512,512,15,65,472,396],"assets/gifts/valentinebox-1/model.png":[512,512,9,0,468,509],"assets/gifts/crystalball-1/model.png":[512,512,7,8,483,502],"assets/gifts/skullflower-1/model.png":[512,512,12,30,482,461],"assets/gifts/flyingbroom-1/model.png":[512,512,15,13,478,484],"assets/gifts/madpumpkin-1/model.png":[512,512,16,19,471,486],"assets/gifts/lovecandle-1/model.png":[512,512,29,10,435,450],"assets/gifts/sakuraflower-1/model.png":[512,512,39,35,434,434],"assets/gifts/jinglebells-1/model.png":[512,512,4,9,498,467],"assets/gifts/tophat-1/model.png":[512,512,13,61,486,384],"assets/gifts/hangingstar-1/model.png":[512,512,47,2,397,496],"assets/gifts/jellybunny-1/model.png":[512,512,27,75,460,357],"assets/gifts/sleighbell-1/model.png":[512,512,59,41,358,421],"assets/gifts/berrybox-1/model.png":[512,512,4,43,503,443],"assets/gifts/bunnymuffin-1/model.png":[512,512,61,18,390,473],"assets/gifts/snowmittens-1/model.png":[512,512,33,22,427,468],"assets/gifts/evileye-1/model.png":[512,512,8,8,491,494],"assets/gifts/jollychimp-1/model.png":[512,512,3,13,492,494],"assets/gifts/finepen-1/model.png":[512,512,53,59,402,397],"assets/gifts/joyfulbundle-1/model.png":[512,512,10,8,488,493],"assets/gifts/santahat-1/model.png":[512,512,22,92,486,340],"assets/gifts/mythmask-1/model.png":[512,512,93,49,361,384],"assets/gifts/snowglobe-1/model.png":[512,512,73,47,373,418],"assets/gifts/spyagaric-1/model.png":[512,512,59,6,381,505],"assets/gifts/surgeboard-1/model.png":[512,512,11,43,486,438],"assets/gifts/moonpendant-1/model.png":[512,512,100,6,315,488],"assets/gifts/lightsword-1/model.png":[512,512,36,15,434,461],"assets/gifts/inputkey-1/model.png":[512,512,25,46,460,422],"assets/gifts/eternalcandle-1/model.png":[512,512,8,7,489,503],"assets/gifts/faithamulet-1/model.png":[512,512,5,1,481,511],"assets/gifts/swagbag-1/model.png":[512,512,40,6,429,493],"assets/gifts/libertyfigure-1/model.png":[512,512,68,4,372,506],"assets/gifts/snoopdogg-1/model.png":[512,512,62,44,379,468],"assets/gifts/springbasket-1/model.png":[512,512,34,43,459,460],"assets/gifts/bowtie-1/model.png":[512,512,1,114,510,299],"assets/gifts/deskcalendar-1/model.png":[512,512,8,17,492,489],"assets/gifts/lushbouquet-1/model.png":[512,512,10,36,495,476],"assets/gifts/witchhat-1/model.png":[512,512,3,6,506,502],"assets/gifts/cookieheart-1/model.png":[512,512,11,29,483,464],"assets/gifts/restlessjar-1/model.png":[512,512,106,53,301,457],"assets/gifts/cloverpin-1/model.png":[512,512,25,26,457,461],"assets/gifts/stellarrocket-1/model.png":[512,512,19,17,480,480],"assets/gifts/hexpot-1/model.png":[512,512,21,14,468,485],"assets/gifts/homemadecake-1/model.png":[512,512,5,2,503,509],"assets/gifts/winterwreath-1/model.png":[512,512,22,39,474,450],"assets/gifts/moussecake-1/model.png":[512,512,57,3,397,498],"assets/gifts/prettyposy-1/model.png":[512,512,11,8,492,495],"assets/gifts/partysparkler-1/model.png":[512,512,23,0,435,463],"assets/gifts/gingercookie-1/model.png":[512,512,26,14,459,480],"assets/gifts/spicedwine-1/model.png":[512,512,132,18,288,463],"assets/gifts/bdaycandle-1/model.png":[512,512,6,59,502,452],"assets/gifts/starnotepad-1/model.png":[512,512,12,41,420,436],"assets/gifts/holidaydrink-1/model.png":[512,512,42,14,430,471],"assets/gifts/timelessbook-1/model.png":[512,512,22,18,457,482],"assets/gifts/tamagadget-1/model.png":[512,512,32,29,461,473],"assets/gifts/moneypot-1/model.png":[512,512,9,27,496,482],"assets/gifts/freshsocks-1/model.png":[512,512,4,25,497,475],"assets/gifts/moodpack-1/model.png":[512,512,42,36,390,464],"assets/gifts/jesterhat-1/model.png":[512,512,4,66,505,355],"assets/gifts/hypnolollipop-1/model.png":[512,512,52,12,404,488],"assets/gifts/jackinthebox-1/model.png":[512,512,1,33,505,474],"assets/gifts/victorymedal-1/model.png":[512,512,21,7,475,474],"assets/gifts/happybrownie-1/model.png":[512,512,58,88,415,411],"assets/gifts/petsnake-1/model.png":[512,512,35,16,471,485],"assets/gifts/snakebox-1/model.png":[512,512,39,56,439,454],"assets/gifts/icecream-1/model.png":[512,512,78,26,387,479],"assets/gifts/candycane-1/model.png":[512,512,48,16,428,472],"assets/gifts/easteregg-1/model.png":[512,512,22,36,487,456],"assets/gifts/xmasstocking-1/model.png":[512,512,16,41,486,432],"assets/gifts/lolpop-1/model.png":[512,512,30,30,433,424],"assets/gifts/bigyear-1/model.png":[512,512,23,8,473,495],"assets/gifts/instantramen-1/model.png":[512,512,51,14,454,483],"assets/gifts/poolfloat-1/model.png":[512,512,13,64,490,383],"assets/gifts/vicecream-1/model.png":[512,512,29,15,432,491],"assets/gifts/whipcupcake-1/model.png":[512,512,57,5,399,491],"assets/gifts/chillflame-1/model.png":[512,512,43,11,369,499],"assets/gifts/lunarsnake-1/model.png":[512,512,17,32,483,465]};
function CaseModel({gift,cx,cy,size,index}:{gift:GiftItem;cx:number;cy:number;size:number;index:number}) {
  const b=caseModelBounds[gift.image||""];
  return <g className={`live-case-nft ${index===3?"live-case-nft-hero":`live-case-nft-${index}`}`}>
    {b?<svg x={cx-size/2} y={cy-size/2} width={size} height={size} viewBox={`${b[2]} ${b[3]} ${b[4]} ${b[5]}`} preserveAspectRatio="xMidYMid meet" overflow="hidden">
      <image href={imageSrc(gift)} x="0" y="0" width={b[0]} height={b[1]}/>
    </svg>:<image href={imageSrc(gift)} x={cx-size/2} y={cy-size/2} width={size} height={size} preserveAspectRatio="xMidYMid meet"/>}
  </g>;
}
function CaseCard({c,onClick}:{c:CaseItem;onClick:()=>void}) {
  const {byId}=React.useContext(CatalogContext);
  const cardRef=useRef<HTMLButtonElement>(null);
  const paintId=React.useId().replace(/:/g,"");
  const [visible,setVisible]=useState(false);
  const reduced=useReducedMotion();
  const free=c.id==="free-case";
  useEffect(()=>{
    const el=cardRef.current;if(!el||free||reduced)return;
    let inView=typeof IntersectionObserver==="undefined";
    const sync=()=>setVisible(inView&&!document.hidden);
    const observer=typeof IntersectionObserver!=="undefined"?new IntersectionObserver(entries=>{inView=!!entries[0]?.isIntersecting;sync();},{threshold:.08}):null;
    if(observer)observer.observe(el);else sync();
    document.addEventListener("visibilitychange",sync);
    return()=>{observer?.disconnect();document.removeEventListener("visibilitychange",sync);};
  },[free,reduced]);
  if(free)return <button className="case-card free-art-card" onClick={()=>{tap();onClick();}} aria-label="Бесплатный кейс"><img src="/assets/banners/free-case.png" alt="Бесплатный кейс" loading="lazy"/></button>;
  const art=caseArt[c.theme]||caseArt.cloud;
  const actual=c.items.filter(p=>!isStarPrize(p)).map(p=>byId.get(p.gift_id)).filter((g):g is GiftItem=>!!g?.image);
  const actualIds=new Set(actual.map(g=>g.id));
  const chosen=[...new Set([...art.gifts.filter(id=>actualIds.has(id)),...actual.map(g=>g.id)])].slice(0,4).map(id=>byId.get(id)!);
  const [light,top,face,side,glow]=art.colors;
  const style={"--case-light":light,"--case-top":top,"--case-face":face,"--case-side":side,"--case-glow":glow} as React.CSSProperties;
  const positions=[[65,104,64],[104,94,74],[139,108,65]];
  return <button ref={cardRef} type="button" className={`case-card live-case-tile${visible&&!reduced?" is-live":""}`} style={style} onClick={()=>{tap();onClick();}} aria-label={`${c.name}, ${fmt(c.price_stars)} звёзд`}>
    <div className="live-case-price"><StarPrice value={c.price_stars}/></div>
    <div className="live-case-floor" aria-hidden="true"/>
    <svg className="live-case-scene" viewBox="0 0 220 226" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${paintId}-front`} x1="0" y1="0" x2=".85" y2="1"><stop stopColor="var(--case-top)"/><stop offset=".8" stopColor="var(--case-face)"/></linearGradient>
        <linearGradient id={`${paintId}-side`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="var(--case-face)"/><stop offset="1" stopColor="var(--case-side)"/></linearGradient>
        <linearGradient id={`${paintId}-lid`} x1="0" y1="0" x2=".95" y2="1"><stop stopColor="var(--case-top)"/><stop offset="1" stopColor="var(--case-face)"/></linearGradient>
        <linearGradient id={`${paintId}-lip`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="var(--case-light)"/><stop offset="1" stopColor="var(--case-top)"/></linearGradient>
        <linearGradient id={`${paintId}-inside`} x1="0" y1="0" x2=".65" y2="1"><stop stopColor="var(--case-side)"/><stop offset="1" stopColor="#15232a"/></linearGradient>
        <radialGradient id={`${paintId}-shadow`}><stop stopColor="#000" stopOpacity=".33"/><stop offset="1" stopColor="#000" stopOpacity="0"/></radialGradient>
      </defs>
      <ellipse cx="110.5" cy="179.5" rx="87" ry="17" fill={`url(#${paintId}-shadow)`}/>
      <g className="live-case-float">
        <g className="live-case-lid">
          <path d="M98 65 L181 87 L198 148 L115 126 Z" fill={`url(#${paintId}-lid)`}/>
          <path d="M98 65 L104 61 L187 83 L181 87 Z" fill={`url(#${paintId}-lip)`}/>
          <path d="M181 87 L187 83 L204 144 L198 148 Z" fill="var(--case-side)"/>
          <path d="M98 65 L181 87 L198 148 L115 126 Z" fill="none" stroke="var(--case-light)" strokeWidth="2.1" strokeLinejoin="round"/>
          <path d="M104 61 L187 83 L204 144" fill="none" stroke="var(--case-light)" strokeOpacity=".88" strokeWidth="1.15" strokeLinejoin="round"/>
        </g>
        <path d="M34 123 L99 92 L175 115 L108 147 Z" fill="var(--case-side)"/>
        <path d="M38 123 L100 96 L170 115 L108 142 Z" fill={`url(#${paintId}-inside)`}/>
        <path d="M38 123 L100 96 L100 108 L48 133 Z" fill="var(--case-face)" opacity=".8"/>
        <path d="M100 96 L170 115 L157 125 L100 108 Z" fill="var(--case-side)"/>
        <path d="M34 123 L99 92 L100 96 L38 123 Z" fill="var(--case-light)"/>
        <path d="M99 92 L175 115 L170 115 L100 96 Z" fill="var(--case-top)"/>
        {chosen.slice(0,3).map((g,i)=><CaseModel key={g.id} gift={g} cx={positions[i][0]} cy={positions[i][1]} size={positions[i][2]} index={i}/>)}
        <path d="M34 123 L108 147 L108 189 L34 165 Z" fill={`url(#${paintId}-front)`}/>
        <path d="M108 147 L175 115 L175 157 L108 189 Z" fill={`url(#${paintId}-side)`}/>
        <path d="M34 123 L38 123 L108 142 L108 147 Z" fill="var(--case-light)"/>
        <path d="M108 142 L170 115 L175 115 L108 147 Z" fill="var(--case-light)" opacity=".9"/>
        <path d="M34 123 L108 147 L175 115" fill="none" stroke="var(--case-light)" strokeWidth="1.5" strokeLinejoin="round"/>
        <path d="M34 123 L34 165 M108 147 L108 189" fill="none" stroke="var(--case-light)" strokeOpacity=".86" strokeWidth="1.55"/>
        <path d="M34 165 L108 189 L175 157" fill="none" stroke="var(--case-side)" strokeOpacity=".4" strokeWidth=".7"/>
        <path className="live-case-cloud" transform="matrix(1 .324 0 1 57 143)" d="M6.5 15.8 C2.9 15.8 0 13 0 9.5 C0 6 3.1 3.2 6.6 3.6 C8 1.2 10.8 0 13.7 0 C18 0 21.3 2.8 22 6.3 C25.5 5.7 28 8 28 11 C28 13.7 25.9 15.8 22.8 15.8 Z" fill="#fff"/>
        {chosen[3]&&<CaseModel gift={chosen[3]} cx={164} cy={151} size={78} index={3}/>}
      </g>
    </svg>
    <span className="live-case-name">{c.name}</span>
  </button>;
}
function CaseDetail({c,opening,roulettePrizes,rouletteFastMode,openCount,fastMode,onFastModeChange,onCountChange,freeCaseRemainingMs,onOpen,onRouletteComplete}:{c:CaseItem;opening:boolean;roulettePrizes:CasePrize[]|null;rouletteFastMode:boolean;openCount:number;fastMode:boolean;onFastModeChange:(value:boolean)=>void;onCountChange:(count:number)=>void;freeCaseRemainingMs:number;onOpen:(fast:boolean)=>void;onRouletteComplete:()=>void}) {
  const {byId}=React.useContext(CatalogContext);
  const prizes=c.items.map(item=>({item,gift:byId.get(item.gift_id)})).sort((a,b)=>Number(isStarPrize(a.item))-Number(isStarPrize(b.item)));
  const count=c.id==="free-case"?1:Math.max(1,Math.min(5,openCount));
  const totalCost=c.price_stars*count;
  const [soundEnabled,setSoundEnabled]=useState(readCaseSound);
  const audioRef=useRef<CaseReelAudio|null>(null);
  if(!audioRef.current)audioRef.current=new CaseReelAudio(soundEnabled);
  const audio=audioRef.current;
  useEffect(()=>{
    const onVisibility=()=>{if(document.hidden)audio.stop();};
    document.addEventListener("visibilitychange",onVisibility);
    return()=>{document.removeEventListener("visibilitychange",onVisibility);audio.dispose();};
  },[audio]);
  const toggleSound=()=>{
    const next=!soundEnabled;
    audio.setEnabled(next);
    if(next)audio.unlock();
    setSoundEnabled(next);
    try{localStorage.setItem(CASE_SOUND_KEY,next?"on":"off");}catch{}
  };
  const multiHeight=count>1?Math.max(235,count*62+72):undefined;
  const countOptions=c.id==="free-case"?[1]:[1,2,3,4,5];
  return <div className="page-stack case-detail-page">
    <div className={`case-detail-hero theme-${c.theme} ${count>1?"case-detail-hero-multi":""}`} style={multiHeight?{height:multiHeight}:undefined}>
      <div className="case-wheel-label">{roulettePrizes?(count>1?`ОТКРЫТИЕ ×${count}`:"ОТКРЫТИЕ КЕЙСА"):opening?"ПОДГОТАВЛИВАЕМ ОТКРЫТИЕ":count>1?`${c.name} · ×${count}`:c.name}</div>
      <div className="case-wheel-pointer case-wheel-pointer-top" aria-hidden="true"/>
      <div className="case-wheel-pointer case-wheel-pointer-bottom" aria-hidden="true"/>
      {roulettePrizes
        ? <CaseRoulette c={c} selected={roulettePrizes} fast={c.id==="free-case"?false:rouletteFastMode} onComplete={onRouletteComplete} audio={audio}/>
        : opening
          ? <div className="case-wheel-window case-wheel-loading"><span>Подготавливаем прокрутку…</span></div>
          : <CaseMultiPreview c={c} count={count}/>}

    </div>
    <div className="case-open-footer">
      {c.id==="free-case" && freeCaseRemainingMs>0 && <div className="free-case-cooldown"><Clock3 size={14}/><b>{formatCompactCountdown(freeCaseRemainingMs)}</b></div>}
      <Button kind="primary" disabled={opening||(c.id==="free-case"&&freeCaseRemainingMs>0)} onClick={()=>{audio.unlock();onOpen(c.id==="free-case"?false:fastMode);}}>
        {opening?"Открываем...":c.price_stars===0?"Открыть бесплатно":<>Открыть за <CurrencyIcon/> {fmt(totalCost)}</>}
      </Button>
      <div className="case-open-controls">
        <div className="case-count-selector" aria-label="Количество кейсов">
          {countOptions.map(n=><button key={n} type="button" className={count===n?"active":""} disabled={opening} onClick={()=>onCountChange(n)}>x{n}</button>)}
        </div>
        {c.id!=="free-case"&&<button className={`case-quick-open ${fastMode?"active":""}`} type="button" title={fastMode?"Обычная прокрутка":"Быстрая прокрутка"} aria-label="Быстрая прокрутка" aria-pressed={fastMode} disabled={opening} onClick={()=>onFastModeChange(!fastMode)}><Zap size={20} fill={fastMode?"currentColor":"none"}/></button>}
        <button className={`case-quick-open ${soundEnabled?"active":""}`} type="button" title={soundEnabled?"Выключить звук":"Включить звук"} aria-label="Звук рулетки" aria-pressed={soundEnabled} onClick={toggleSound}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/>{soundEnabled?<><path d="M15 9a4 4 0 0 1 0 6"/><path d="M18 6a8 8 0 0 1 0 12"/></>:<><path d="m16 9 5 6"/><path d="m21 9-5 6"/></>}</svg>
        </button>
      </div>
    </div>
    <div className="section-row"><h2>Что может выпасть</h2><span className="muted">{prizes.length} призов</span></div>
    {!opening&&<div className="reel-preview-note"><span className="live-dot"/> {count>1?`Одновременно откроется ${count} кейса`:"Внутри кейса — оригинальные Telegram Gifts"}</div>}
    {c.id!=="free-case"&&<div className="case-pity-note"><Shield size={15}/><span>На каждом 7-м открытии этого кейса гарантирован NFT стоимостью не ниже цены кейса. В остальных открытиях — NFT дешевле цены кейса или 100/300 ⭐ (по весам призов).</span></div>}
    <div className="prize-carousel">
      {prizes.map(({item,gift})=>{
        const value=isStarPrize(item)?starPrizeAmount(item):(gift?.price_stars||0);
        return <div className={`prize-tile ${isStarPrize(item)?"prize-tile-stars":""}`} key={item.gift_id}>
          <PrizeVisual prize={item}/>
          <b>{prizeName(item,byId)}</b>
          <StarPrice value={value}/>
          <span className={`rarity ${isStarPrize(item)?starTier(starPrizeAmount(item)):rarityClass(gift?.rarity||"Обычный")}`}>{isStarPrize(item)?"Звёзды":gift?.rarity||"Подарок"}</span>
        </div>;
      })}
    </div>
  </div>;
}

function ShopScreen({items,search,setSearch,sort,setSort,rarity,setRarity,onGift}:{items:GiftItem[];search:string;setSearch:(v:string)=>void;sort:"asc"|"desc";setSort:(v:"asc"|"desc")=>void;rarity:string;setRarity:(v:string)=>void;onGift:(g:GiftItem)=>void}) {
  const {gifts}=React.useContext(CatalogContext);
  const rarities=["Все","Обычный","Необычный","Редкий","Эпический","Легендарный","Мифический"];
  return <div className="shop-page">
    <div className="page-title centered"><h1>Магазин подарков</h1></div>
    <div className="shop-controls"><div className="search-box"><Search size={17}/><input aria-label="Поиск подарков" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Найти подарок"/>{search&&<button className="clear-search" type="button" aria-label="Очистить поиск" onClick={()=>setSearch("")}>×</button>}</div><button className="sort-button" onClick={()=>setSort(sort==="asc"?"desc":"asc")}>{sort==="asc"?"Сначала дешевле":"Сначала дороже"} <ArrowDownUp size={15}/></button></div>
    <div className="rarity-filters">{rarities.map(r=><button key={r} aria-pressed={rarity===r} className={rarity===r?"chosen":""} onClick={()=>setRarity(r)}>{r}</button>)}</div>
    <div className="shop-grid">{items.map(g=><button className="shop-item" key={g.id} onClick={()=>onGift(g)}>
      <div className="shop-image-wrap"><GiftImage gift={g}/></div>
      <div className="shop-price"><CurrencyIcon/>{fmt(g.price_stars)}</div>
      <div className="shop-name">{g.name}</div>
    </button>)}</div>
    {items.length===0&&<div className="account-empty"><Search size={28}/><h3>Ничего не найдено</h3><p>Попробуй другое название или сбрось фильтры.</p><button className="small-button" onClick={()=>{setSearch("");setRarity("Все");}}>Сбросить фильтры</button></div>}
    <div className="catalog-count">{items.length} из {gifts.length} подарков</div>
  </div>;
}

function SeasonClock() {
  const [now,setNow] = React.useState(Date.now);
  React.useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[]);
  const period=14*86400;
  const seconds=period-((Math.floor(now/1000)-Date.UTC(2026,10,23)/1000)%period+period)%period;
  const units=[Math.floor(seconds/86400),Math.floor(seconds/3600)%24,Math.floor(seconds/60)%60,seconds%60];
  return <div className="leader-countdown">{["дни","часы","минуты","секунды"].map((unit,i)=><div key={unit}><b>{String(units[i]).padStart(2,"0")}</b><span>{unit}</span></div>)}</div>;
}
type LeaderEntry = {tg_id:number;name:string;photo_url:string|null;spent_stars:number;best_nft:GiftItem|null};
type LeaderData = {entries:LeaderEntry[];me:{tg_id:number;spent_stars:number;best_nft:GiftItem|null}};
type LeaderRow = {key:string;name:string;photo:string|null;total:number;seedIndex:number|null;gift:{name:string;src:string}|null;nft:GiftItem|null;tgId:number|null};

function mergeLeaderRows(entries:LeaderEntry[]):LeaderRow[] {
  // Keep the original table's names, amounts, avatars and gifts intact.
  const original:LeaderRow[]=seasonNames.map((name,i)=>({
    key:`original-${i}`,name,photo:`/assets/season-avatars/${i+1}.webp`,
    total:300000-Math.round(i*(2040+i*6)),seedIndex:i,
    gift:seasonCatalog[[0,5,14,1,3,7,4,2,9,6,8,10][i%12]],nft:null,tgId:null
  }));
  const real:LeaderRow[]=entries.map(entry=>({key:`user-${entry.tg_id}`,name:entry.name,
    photo:entry.photo_url,total:entry.spent_stars,seedIndex:null,gift:null,nft:entry.best_nft,tgId:entry.tg_id}));
  // Stable sort keeps original rows ahead at equal totals: a player must exceed the score.
  return [...original,...real].sort((a,b)=>b.total-a.total).slice(0,seasonNames.length);
}

type ProfileRating = {level:number;points:number;spent_stars:number;adjustment:number;progress:number;required:number;next_level:number|null;max_level:number};
type PlayerStats = {spent_stars:number;month_spent_stars:number;wager_stars:number;settled_bets:number;winning_bets:number;winrate:number|null;rating?:ProfileRating};
function isProfileRating(r:ProfileRating|undefined):r is ProfileRating {
  return !!r&&[r.level,r.points,r.spent_stars,r.adjustment,r.progress,r.required,r.max_level].every(Number.isSafeInteger)&&r.level>=1&&r.max_level===99&&r.level<=r.max_level&&r.required===10000*(1+Math.floor(Math.min(r.level,98)/2))&&r.points>=0&&r.spent_stars>=0&&r.progress>=0&&r.progress<=r.required&&(r.level===r.max_level?r.next_level===null:r.next_level===r.level+1);
}
// Telegram-inspired silhouettes; the number is always live text, never an image.
function RatingBadge({level,className=""}:{level:number;className?:string}) {
  const early=["", "M12 5H52Q58 5 58 13V31Q58 51 32 60Q6 51 6 31V13Q6 5 12 5Z", "M17 5H47Q59 5 59 17V47Q59 59 47 59H17Q5 59 5 47V17Q5 5 17 5Z", "M12 9Q32 2 52 9Q63 13 57 29Q49 50 32 59Q15 50 7 29Q1 13 12 9Z", "M32 3Q36 3 40 7L57 24Q65 32 57 40L40 57Q32 65 24 57L7 40Q-1 32 7 24L24 7Q28 3 32 3Z", "M14 5H50Q54 5 56 12L62 33Q63 37 58 40L34 60Q32 62 30 60L6 40Q1 37 2 33L8 12Q10 5 14 5Z", "M32 3L58 17V47L32 62L6 47V17Z", "M20 3H44L61 24L54 49L32 62L10 49L3 24Z", "M20 3H44L61 20V44L44 61H20L3 44V20Z", "M32 3A29 29 0 1 1 32 61A29 29 0 1 1 32 3Z"];
  const shield=level<20?"M13 5H51Q59 5 59 13V45L32 60L5 45V13Q5 5 13 5Z":level<30?"M5 10Q19 17 32 8Q45 17 59 10V51Q59 59 51 59H13Q5 59 5 51Z":level<40?"M5 8Q19 17 32 8Q45 17 59 8V45L32 60L5 45Z":level<50?"M2 12L18 17L32 3L46 17L62 12L53 53Q51 59 44 59H20Q13 59 11 53Z":level<60?"M2 12L18 17L32 3L46 17L62 12L54 47L32 61L10 47Z":level<70?"M32 2L45 13L60 17L57 32L60 47L45 51L32 62L19 51L4 47L7 32L4 17L19 13Z":level<80?"M32 2L41 9L54 8L55 21L63 32L55 43L54 56L41 55L32 62L23 55L10 56L9 43L1 32L9 21L10 8L23 9Z":level<90?"M32 2L41 8L53 8L56 20L63 32L56 44L53 56L41 56L32 62L23 56L11 56L8 44L1 32L8 20L11 8L23 8Z":"M32 2L59 16V43L32 62L5 43V16Z";
  return <svg className={`rating-badge ${className}`} viewBox="0 0 64 64" aria-hidden="true"><path d={level<10?early[level]:shield} fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/><text x="32" y="33" textAnchor="middle" dominantBaseline="central" fill="#16191e" fontSize={level<10?31:25} fontWeight="800" fontFamily="system-ui,sans-serif">{level}</text></svg>;
}
function RatingSheet({rating,onClose}:{rating:ProfileRating;onClose:()=>void}) {
  const reduced=useReducedMotion();
  const [shown,setShown]=useState(reduced?rating.progress:0);
  const maximum=rating.next_level===null;
  const percent=100*rating.progress/rating.required;
  useEffect(()=>{
    if(reduced){setShown(rating.progress);return;}
    let frame=0;let start:number|null=null;
    const tick=(t:number)=>{if(start===null)start=t;const fraction=Math.max(0,Math.min(1,(t-start-240)/820));setShown(Math.round(rating.progress*(1-Math.pow(1-fraction,3))));if(fraction<1)frame=requestAnimationFrame(tick);};
    frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
  },[rating.progress,reduced]);
  return <div className="rating-sheet">
    <div className="rating-window">
      <span className="sheet-grabber" aria-hidden="true"/>
      <motion.div className="rating-hero" initial={{opacity:0,scale:reduced?1:.92}} animate={{opacity:1,scale:1}} transition={reduced?{duration:0}:{type:"spring",stiffness:300,damping:25,delay:.1}}>
        <RatingBadge level={rating.level}/><h2>Уровень {rating.level}</h2>
        <span className="rating-subtitle">Рейтинг CloudeGift</span>
      </motion.div>
      <div className="rating-progress-area">
        <div className="rating-progress-labels"><span>Уровень {rating.level}</span><span>{maximum?"Максимум":`Уровень ${rating.next_level}`}</span></div>
        <div className="rating-track" role="progressbar" aria-label="Прогресс уровня" aria-valuemin={0} aria-valuemax={rating.required} aria-valuenow={rating.progress}>
          <motion.span className="rating-fill" initial={{width:reduced?`${percent}%`:"0%"}} animate={{width:`${percent}%`}} transition={reduced?{duration:0}:{duration:.82,delay:.24,ease:[.22,1,.36,1]}}/>
        </div>
        <div className="rating-progress-value"><span aria-hidden="true"><CurrencyIcon/> {maximum?"Максимальный уровень":<>{fmt(shown)} <small>/ {fmt(rating.required)}</small></>}</span><span className="rating-sr-only">{maximum?"Максимальный уровень":`${fmt(rating.progress)} из ${fmt(rating.required)} очков`}</span></div>
      </div>
      <div className="rating-totals"><div><span>Потрачено за всё время</span><strong><StarPrice value={rating.spent_stars}/></strong></div><div><span>Очки рейтинга</span><strong>{fmt(rating.points)}</strong></div>{rating.adjustment!==0&&<div className="rating-adjustment"><span>Корректировка администратора</span><strong>{rating.adjustment>0?"+":"−"}{fmt(Math.abs(rating.adjustment))}</strong></div>}</div>
      <div className="rating-explainer"><h3>Как считается рейтинг</h3>
        <div><span className="rating-info-icon"><CurrencyIcon/></span><p><b>Подтверждённые расходы</b><small>За каждую потраченную звезду начисляется 1 очко. Учитываются покупки, кейсы и ставки.</small></p></div>
        <div><span className="rating-info-icon"><TrendingUp size={19}/></span><p><b>Уровни от 1 до 99</b><small>До 2-го уровня — 10 000 очков. Дальше пороги растут; 99-й уровень — 24 990 000 очков. Прежние расходы учтены.</small></p></div>
        <div><span className="rating-info-icon"><Shield size={19}/></span><p><b>Отдельно от баланса</b><small>Пополнения, выводы и бесплатные подарки не дают очков. Уровень не влияет на шансы выигрыша.</small></p></div>
      </div>
    </div>
    <motion.button type="button" className="rating-done" whileTap={{scale:reduced?1:.97}} onClick={onClose}>Хорошо</motion.button>
  </div>;
}
function usePlayerStats(token:string,target:number|null,enabled=true){
  const [stats,setStats]=useState<PlayerStats|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    setStats(null);setFailed(false);
    if(!token||!enabled)return;
    let active=true;let timer=0;
    const refresh=async()=>{
      try{
        const result=await api<PlayerStats>(`/api/player-stats${target===null?"":`?tg_id=${target}`}`);
        if(![result.spent_stars,result.month_spent_stars,result.wager_stars,result.settled_bets,result.winning_bets].every(x=>Number.isFinite(x)&&x>=0)||!(result.winrate===null||(Number.isFinite(result.winrate)&&result.winrate>=0&&result.winrate<=100)))throw new Error("Invalid stats");
        if(active){setStats(result);setFailed(false);}
      }catch{if(active)setFailed(true);}
      finally{if(active)timer=window.setTimeout(refresh,20000);}
    };
    void refresh();return()=>{active=false;window.clearTimeout(timer);};
  },[token,target,enabled]);
  return {stats,failed};
}
// Examples for the original static leaderboard, not actual player history.
function demoPlayerStats(row:LeaderRow):PlayerStats{
  const i=row.seedIndex??0;
  const variation=((i*73+19)%97)/97;
  const wager=Math.round(row.total*(.64+.26*variation));
  const bets=Math.max(1,Math.floor(wager/(55+((i*37+11)%145))));
  const wins=Math.floor(bets*(.12+.20*(((i*41+31)%89)/89)));
  return {spent_stars:row.total,month_spent_stars:Math.round(row.total*(.18+.32*variation)),wager_stars:wager,settled_bets:bets,winning_bets:wins,winrate:Math.round(wins/bets*10000)/100};
}
function PlayerStatsRows({stats,showSpent=true}:{stats:PlayerStats|null;showSpent?:boolean}){
  const amount=(value:number|undefined)=>value===undefined?"—":<><span>{fmt(value)}</span><CurrencyIcon/></>;
  const count=(value:number|undefined)=>value===undefined?"—":fmt(value);
  return <dl className="player-stat-rows">
    {showSpent&&<div><dt>Всего потрачено</dt><dd>{amount(stats?.spent_stars)}</dd></div>}
    <div><dt>Объём ставок</dt><dd>{amount(stats?.wager_stars)}</dd></div>
    <div><dt>За месяц <span className="player-stats-muted">(лидерборд)</span></dt><dd>{amount(stats?.month_spent_stars)}</dd></div>
    <div><dt>Всего ставок</dt><dd>{count(stats?.settled_bets)}</dd></div>
    <div><dt>Выигрышных</dt><dd>{count(stats?.winning_bets)}</dd></div>
    <div><dt>Винрейт</dt><dd>{stats?.winrate==null?"—":`${stats.winrate.toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})}%`}</dd></div>
  </dl>;
}
function LeaderStatsSheet({row,rank,token,onClose}:{row:LeaderRow;rank:number;token:string;onClose:()=>void}){
  const isDemo=row.seedIndex!==null;
  const {stats,failed}=usePlayerStats(token,row.tgId,!isDemo);
  const data=isDemo?demoPlayerStats(row):stats;
  return <div className="player-stats-sheet">
    <div className="player-stats-window">
    <span className="sheet-grabber" aria-hidden="true"/>
    <div className="player-stats-head">
      <div className="player-stats-identity"><span className="leader-avatar"><span>{Array.from(row.name)[0]?.toUpperCase()||"?"}</span>{row.photo&&<img src={row.photo} alt="" onError={e=>{e.currentTarget.style.display="none";}}/>}</span><b title={row.name}>{row.name}</b></div>
      <span className="player-stats-rank">{rank?`Место #${rank}`:"Вне топа"}</span>
    </div>
    <div className="player-stats-card">
      <div className="player-stats-title"><h3>Статистика</h3>{isDemo&&<span>Условные данные</span>}</div>
      <PlayerStatsRows stats={data}/>
      {!isDemo&&!stats?<p role="status">{failed?"Не удалось загрузить статистику. Повторяем запрос…":"Загрузка…"}</p>:null}
    </div>
    {(row.gift||row.nft)&&<div className="player-stats-gift">{row.gift?<img src={row.gift.src} alt=""/>:row.nft&&<GiftImage gift={row.nft}/>}<span><small>{isDemo?"Подарок":"Самый дорогой NFT"}</small><b>{row.gift?.name||row.nft?.name}</b></span>{row.nft&&<StarPrice value={row.nft.price_stars}/>}</div>}
    </div>
    <motion.button type="button" className="player-stats-done" whileTap={{scale:.97}} onClick={onClose}>Хорошо</motion.button>
  </div>;
}

function LeadersScreen({token,photoUrl,onSelect}:{token:string;photoUrl:string;onSelect:(row:LeaderRow,rank:number)=>void}) {
  const [data,setData]=React.useState<LeaderData|null>(null);
  const [failed,setFailed]=React.useState(false);
  React.useEffect(()=>{
    setData(null);setFailed(false);
    if(!token)return;
    let active=true;
    let timer:number;
    const refresh=async()=>{
      try{const response=await api<LeaderData>("/api/leaders");if(active){setData(response);setFailed(false);}}
      catch{if(active)setFailed(true);}
      finally{if(active)timer=window.setTimeout(refresh,5000);}
    };
    void refresh();
    return()=>{active=false;window.clearTimeout(timer);};
  },[token]);
  const art=(i:number)=><img className="gift-image" src={topGifts[i].src} alt={topGifts[i].name} loading="lazy"/>;
  const rows=mergeLeaderRows(data?.entries||[]);
  const me=data?.me;
  const rank=me?rows.findIndex(row=>row.tgId===me.tg_id)+1:0;
  const best=me?.best_nft;
  return <div className="page-stack leaderboard-screen">
    <section className="leader-hero">
      <div className="leader-hero-gifts">{heroGifts.map(i=><div className="leader-hero-gift" key={i}>{art(i)}</div>)}</div>
      <h1>Лидеры</h1><p>До конца двухнедельного сезона</p>
      <SeasonClock/>
    </section>
    <section className="leader-bonus"><h2>Дополнительные призы</h2><p>Примеры призов для участников топ-100</p>
      <div className="leader-bonus-grid">{bonusGifts.map(([i,n])=><div className="leader-bonus-item" key={i}><div className="leader-bonus-image">{art(i)}</div><b>{n}</b><span>{topGifts[i].name}</span></div>)}</div>
    </section>
    <button type="button" className="leader-you leader-you-click" disabled={!me} onClick={()=>{if(me)onSelect({key:`user-${me.tg_id}`,name:"Вы",photo:photoUrl,total:me.spent_stars,seedIndex:null,gift:null,nft:best||null,tgId:me.tg_id},rank);}}><span className="leader-you-rank">{rank||"—"}</span><div className="leader-avatar"><span>В</span>{photoUrl&&<img src={photoUrl} alt="" onError={e=>{e.currentTarget.style.display="none";}}/>}</div><div className="leader-usercopy"><b>Вы</b>{me?<><strong><CurrencyIcon/>{fmt(me.spent_stars)} <small>потрачено</small></strong><small>{best?`${best.name} · ${fmt(best.price_stars)} ⭐`:"Нет NFT"}</small></>:<small>{failed?"Не удалось загрузить статистику":token?"Загрузка…":"Войдите через Telegram"}</small>}</div>{best?<span className="leader-won-gift" title={`${best.name} · ${fmt(best.price_stars)} ⭐`}><GiftImage gift={best}/></span>:<small>—</small>}</button>
    <div className="leader-list-heading"><b>Таблица лидеров</b><span>{seasonNames.length} позиций</span></div>
    
    <div className="leader-list">{rows.map((row,i)=>{
      const {key,name,total,gift,nft}=row;
      return <div key={key}><button type="button" className="leader-row season-row" aria-haspopup="dialog" onClick={()=>onSelect(row,i+1)}>
        <span className="leader-rank">{i+1}</span><span className="leader-avatar">{row.seedIndex===null&&<span>{Array.from(name)[0]?.toUpperCase()||"?"}</span>}{row.photo&&<img loading="lazy" src={row.photo} alt="" onError={e=>{e.currentTarget.style.display="none";}}/>}</span>
        <span className="leader-usercopy"><b><span className="leader-display-name">{name}</span></b><strong><CurrencyIcon/>{fmt(total)}</strong></span>
        <span className="leader-won-gift">{gift?<img loading="lazy" className="gift-image" src={gift.src} alt={gift.name}/>:nft?<GiftImage gift={nft}/>:<small>—</small>}</span></button>

      </div>;
    })}</div>
  </div>;
}

function ProfileScreen({ token, userId, name, photoUrl, balance, inventory, onTopup, onWithdraw, onGift, onCases, onLeaders, isAdmin, onAdmin, onRating }: {
  token: string;
  userId: number|string; name: string; photoUrl: string; balance:number; inventory: OwnedGift[];
  onTopup: () => void; onWithdraw: () => void; onGift: (gift: GiftItem, uid: string) => void;
  onCases: () => void; onLeaders: () => void; isAdmin: boolean; onAdmin: () => void; onRating:(rating:ProfileRating)=>void;
}) {
  const { byId } = React.useContext(CatalogContext);
  const [failedPhoto, setFailedPhoto] = React.useState("");
  const [order,setOrder]=useState<"recent"|"value">("recent");
  const {stats,failed:statsFailed}=usePlayerStats(token,null);
  const rating=isProfileRating(stats?.rating)?stats.rating:null;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
  const pieces = inventory.flatMap(item => {
    const gift = byId.get(item.giftId);
    return gift ? [{ uid: item.uid, gift, acquiredAt:item.acquiredAt }] : [];
  });
  const featured = pieces.reduce<typeof pieces[number] | undefined>((best, piece) =>
    !best || piece.gift.price_stars > best.gift.price_stars ? piece : best, undefined);

  const total=pieces.reduce((sum,piece)=>sum+piece.gift.price_stars,0);
  const sorted=[...pieces].sort((a,b)=>order==="value"?b.gift.price_stars-a.gift.price_stars:b.acquiredAt-a.acquiredAt);
  return <div className="collector-profile collector-v6 collector-v9">
    <section className="collector-identity" aria-labelledby="collector-name">
      <div className="collector-avatar">{photoUrl && failedPhoto !== photoUrl
        ? <img src={photoUrl} alt="" onError={() => setFailedPhoto(photoUrl)}/>
        : initials || <UserCircle size={36}/>}</div>
      <div className="collector-name-block"><h1 id="collector-name">{name}</h1>{userId&&<span className="collector-tg-id" aria-label={`Telegram ID: ${userId}`}>#{userId}</span>}</div>
      <motion.button type="button" className="profile-rating-trigger" disabled={!rating} aria-label={rating?`Рейтинг профиля, уровень ${rating.level}`:"Рейтинг профиля недоступен"} whileTap={rating?{scale:.96}:undefined} onClick={()=>rating&&onRating(rating)}>
        {rating?<><RatingBadge level={rating.level}/><span>Уровень {rating.level}</span></>:<span>{statsFailed||stats?"Рейтинг недоступен":"Загрузка рейтинга…"}</span>}<ChevronRight size={15}/>
      </motion.button>
    </section>
    <section className="collector-cover" aria-label="Баланс и операции">
      <div className="collector-balance-row">
        <div className="collector-wallet"><small>Баланс</small><div aria-label={`${fmt(balance)} звёзд`}><CurrencyIcon/><AnimatedBalance value={balance}/></div></div>
        <div className="collector-actions"><button type="button" onClick={onTopup}>Пополнить</button><button type="button" onClick={onWithdraw}>Вывести <ArrowUpRight size={13}/></button></div>
      </div>
    </section>
    <div className="collector-summary collector-summary-v8"><div><small>Стоимость инвентаря</small><strong><StarPrice value={total}/></strong><span>{fmt(inventory.length)} NFT</span></div><div><small>Всего потрачено</small><strong>{stats?<StarPrice value={stats.spent_stars}/>:"—"}</strong><span>{statsFailed?"Нет связи":"За всё время"}</span></div></div>
    <button type="button" className="collector-top-link" onClick={onLeaders}><Trophy size={18} strokeWidth={2}/><span>Топ игроков</span><ChevronRight size={17}/></button>
    <details className="collector-stats-panel collector-stats-disclosure"><summary className="collector-stats-title"><h2>Игровая статистика</h2><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary><div className="collector-stats-body"><PlayerStatsRows stats={stats} showSpent={false}/>{!stats&&<p className="collector-stats-hint">{statsFailed?"Не удалось загрузить. Повторяем запрос…":"Загрузка статистики…"}</p>}</div></details>
    {featured && <button type="button" className="collector-feature" onClick={() => onGift(featured.gift, featured.uid)}>
        <span className="collector-feature-copy"><small>Самый ценный подарок</small><strong>{featured.gift.name}</strong><StarPrice value={featured.gift.price_stars}/></span>
        <span className="collector-feature-art"><GiftImage gift={featured.gift}/></span>
      </button>}
    <section aria-labelledby="collector-inventory">
      <div className="collector-heading"><h2 id="collector-inventory">Инвентарь</h2><span>{inventory.length}</span>{pieces.length>1&&<button type="button" className="collector-sort" onClick={()=>setOrder(x=>x==="recent"?"value":"recent")}><ArrowDownUp size={14}/>{order==="recent"?"Новые":"По цене"}</button>}</div>
      {pieces.length > 0 ? <div className="collector-grid">{sorted.map(({uid, gift}, index) =>
        <button type="button" className="collector-piece" key={uid} onClick={() => onGift(gift, uid)}
          style={{animationDelay: (Math.min(index, 5) * 24) + "ms"}}>
          <span className="collector-piece-art"><GiftImage gift={gift}/></span>
          <b>{gift.name}</b><StarPrice value={gift.price_stars}/>
        </button>)}</div> : <div className="collector-empty">
        <Gift size={28} strokeWidth={1.4}/>
        <strong>{inventory.length ? "Подарки пока недоступны" : "Пока нет подарков"}</strong>
        {!inventory.length && <button type="button" onClick={onCases}>Открыть кейсы <ArrowRight size={15}/></button>}
      </div>}
    </section>
    {isAdmin && <button type="button" className="text-action profile-admin" onClick={onAdmin}><Settings size={14}/>Админ-панель</button>}
  </div>;
}

// Angle zero is 12 o'clock. The success arc is centered on 6 o'clock.
function upgradeArcGeometry(chance:number) {
  const span=Math.max(0,Math.min(360,chance*3.6));
  const circumference=2*Math.PI*119;
  const length=circumference*span/360;
  return {span,start:(180-span/2+360)%360,dashArray:`${length} ${Math.max(0,circumference-length)}`,dashOffset:length/2};
}
function upgradeStopDegrees(chance:number,roll:number):number {
  const arc=upgradeArcGeometry(chance);
  // The server draws a uniform integer from 0 to 9999. Use that same draw,
  // at the center of its angular cell, instead of inventing a second result.
  return (arc.start+(roll+.5)*360/10000)%360;
}
function UpgradeScreen({inventory,balance,onBalance,initialUid,token,onBack,onRemove,onAdd,onToast,onBusy}:{inventory:OwnedGift[];balance:number;onBalance:(value:number)=>void;initialUid:string;token:string;onBack:()=>void;onRemove:(uid:string)=>void;onAdd:(id:string,uid:string)=>void;onToast:(s:string)=>void;onBusy:(busy:boolean)=>void}) {
  const {gifts,byId}=React.useContext(CatalogContext);
  // An explicit choice from a gift's details is allowed; never choose the first item automatically.
  const [sourceUid,setSourceUid]=useState(initialUid||"");
  const [sourceMode,setSourceMode]=useState<"gift"|"stars">("gift");
  const [starAmount,setStarAmount]=useState("100");
  const [targetId,setTargetId]=useState("");
  const [picker,setPicker]=useState<"source"|"target"|null>(null);
  const [spinning,setSpinning]=useState(false);
  const rotor=useRef<HTMLDivElement|null>(null);
  const wheelRotation=useRef(0);
  const reduced=useReducedMotion();
  const running=useRef(false);
  const requestRef=useRef<{key:string;id:string;chanceBp:number}|null>(null);
  const [displayChance,setDisplayChance]=useState<number|null>(null);
  const [settled,setSettled]=useState<"success"|"failure"|null>(null);
  const [outcome,setOutcome]=useState<{success:boolean;source?:GiftItem;stars?:number;target:GiftItem;chance:number;uid?:string}|null>(null);
  const source=inventory.find(x=>x.uid===sourceUid);
  const sourceGift=sourceMode==="gift"&&source?byId.get(source.giftId):undefined;
  const stars=Number(starAmount);
  const starValid=sourceMode==="stars"&&/^\d+$/.test(starAmount)&&Number.isSafeInteger(stars)&&stars>=100&&stars<=1000000&&stars<=balance;
  const stake=sourceMode==="stars"?(starValid?stars:0):(sourceGift?.price_stars||0);
  const targets=useMemo(()=>gifts.filter(g=>stake>0&&!g.id.startsWith("stars-")&&g.price_stars*3>=stake*4).sort((a,b)=>a.price_stars-b.price_stars),[gifts,stake]);
  const target=targets.find(g=>g.id===targetId);
  const [preview,setPreview]=useState<{key:string;chance_bp:number}|null>(null);
  const [previewVersion,setPreviewVersion]=useState(0);
  const previewKey=stake&&target?`${sourceMode}:${sourceMode==="stars"?stake:source?.uid}:${target.id}:${stake}:${target.price_stars}`:"";
  useEffect(()=>{
    let active=true;
    setPreview(null);
    if(token&&previewKey&&target&&!spinning&&!outcome){
      const input=sourceMode==="stars"?`stars=${stake}`:`inventory_id=${encodeURIComponent(source!.uid)}`;
      api<{chance_bp:number}>(`/api/upgrades/chance?${input}&target_gift_id=${encodeURIComponent(target.id)}`)
        .then(result=>{if(active)setPreview({key:previewKey,chance_bp:result.chance_bp});})
        .catch(()=>{if(active)setPreview(null);});
    }
    return()=>{active=false;};
  },[token,previewKey,previewVersion,spinning,outcome]);
  const ready=!!preview&&preview.key===previewKey;
  const chance=ready?preview!.chance_bp/100:0;
  const resetSelection=()=>{setDisplayChance(null);setSettled(null);};
  const changeMode=(mode:"gift"|"stars")=>{if(spinning||mode===sourceMode)return;setSourceMode(mode);setSourceUid("");setTargetId("");resetSelection();};
  const quickTarget=(mult:number)=>{
    if(!stake)return;
    const next=targets.find(g=>g.price_stars>=stake*mult);
    if(next){resetSelection();setTargetId(next.id);}else onToast("В каталоге нет цели с таким множителем");
  };
  const run=async()=>{
    if(!stake||!target){onToast("Выбери ставку и целевой подарок");return;}
    if(running.current||outcome)return;
    if(!ready||!preview){setPreviewVersion(v=>v+1);onToast("Проверяем шанс апгрейда");return;}
    const isStars=sourceMode==="stars";
    if(!token||(!isStars&&(!source||!sourceGift||!/^\d+$/.test(source.uid)))){onToast("Открой бота заново через Telegram");return;}
    const requestKey=`${stake}:${target.id}`;
    if(isStars&&requestRef.current?.key!==requestKey){requestRef.current={key:requestKey,id:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join(""),chanceBp:preview.chance_bp};}
    const request=isStars?requestRef.current:null;
    running.current=true;onBusy(true);setPreview(null);setDisplayChance(chance);setSpinning(true);setSettled(null);setOutcome(null);tap();
    try {
      const result=await api<{success:boolean;chance:number;roll:number;inventory_id:number|null;balance:number}>("/api/upgrades",{...(isStars?{stars:stake,request_id:request!.id}:{inventory_id:Number(source!.uid)}),target_gift_id:target.id,expected_chance_bp:request?.chanceBp??preview.chance_bp});
      if(isStars)requestRef.current=null;
      const success=!!result.success,finalChance=result.chance;
      const newInventoryId=result.inventory_id?String(result.inventory_id):undefined;
      if(success&&!newInventoryId)throw new Error("Сервер не вернул ID улучшенного подарка");
      setDisplayChance(finalChance);
      const stopDegrees=upgradeStopDegrees(finalChance,result.roll);
      const from=wheelRotation.current;
      const end=from+360*6+((stopDegrees-(from%360)+360)%360);
      const duration=reduced?0:4200;
      await animatePainted(duration,elapsed=>{
        const t=duration===0?1:elapsed/duration;
        const rotation=from+(end-from)*(1-Math.pow(1-t,4));
        wheelRotation.current=rotation;
        if(rotor.current)rotor.current.style.transform=`rotate(${rotation}deg)`;
      });
      setSettled(success?"success":"failure");
      if(!isStars&&source)onRemove(source.uid);
      if(success&&newInventoryId)onAdd(target.id,newInventoryId);
      if(isStars)onBalance(result.balance);
      setOutcome({success,source:sourceGift,stars:isStars?stake:undefined,target,chance:finalChance,uid:newInventoryId});
      tap();
    } catch(e:any) {
      // A stale quote was rejected before debit. A transport failure retains the request ID for safe replay.
      if(isStars&&String(e.message).startsWith("Шанс изменился"))requestRef.current=null;
      resetSelection();onToast("Апгрейд не выполнен: "+e.message);
    } finally {running.current=false;onBusy(false);setSpinning(false);setPreviewVersion(v=>v+1);}
  };
  const clearResult=()=>{
    const won=outcome?.success?outcome.uid:undefined;
    setOutcome(null);resetSelection();setTargetId("");setSourceMode("gift");setSourceUid(won||"");
  };
  const shownChance=displayChance??chance;
  const greenArc=upgradeArcGeometry(shownChance);
  const chanceLabel=shownChance>0&&shownChance<.01?"< 0,01":Number(shownChance.toFixed(2)).toLocaleString("ru-RU");
  const showChance=displayChance!==null||!!(target&&ready);
  const selectable=picker==="source"?inventory.map(x=>({id:x.uid,gift:byId.get(x.giftId)})).filter((x):x is {id:string;gift:GiftItem}=>!!x.gift):targets.map(g=>({id:g.id,gift:g}));
  return <div className="page-stack upgrade-page">
    <div className="page-title"><h1>Апгрейдер</h1><p>Обычный шанс до 75%. После неудачи повтор с той же целью и стоимостью ставки гарантирован (100%). При неудаче ставка теряется.</p></div>
    <div className={`precision-wheel ${spinning?"is-spinning":""} ${settled?`is-${settled}`:""}`} aria-label={`Шанс улучшения ${chanceLabel}%`}>
      <svg className="precision-dial" viewBox="0 0 300 300" aria-hidden="true">
        <circle cx="150" cy="150" r="145" fill="none" stroke="#ffffff08"/>
        {Array.from({length:60},(_,i)=><line key={i} x1="150" y1="10" x2="150" y2={i%5===0?19:15} transform={`rotate(${i*6} 150 150)`} stroke={i%5===0?"#747f90":"#38404b"} strokeWidth={i%5===0?1.5:1}/>)}
        <circle cx="150" cy="150" r="119" fill="none" stroke="#2a313b" strokeWidth="13"/>
        <g transform="rotate(90 150 150)"><motion.circle cx="150" cy="150" r="119" fill="none" stroke="#64d4b3" strokeWidth="13" strokeLinecap="butt" initial={false} animate={{strokeDasharray:greenArc.dashArray,strokeDashoffset:greenArc.dashOffset}} transition={{duration:reduced?0:.5,ease:[.22,1,.36,1]}}/></g>
        <circle cx="150" cy="150" r="100" fill="#1a1e24" stroke="#ffffff0a"/>
      </svg>
      <div ref={rotor} className="precision-rotor"><div className="precision-needle"/></div>
      <div className="precision-center"><span>{spinning?"АПГРЕЙД":"ШАНС УСПЕХА"}</span><strong>{showChance?chanceLabel:"—"}<small>{showChance?"%":""}</small></strong><p>{settled?settled==="success"?"Готово":"Не в этот раз":spinning?"Улучшение подарка":stake&&target?`×${(target.price_stars/stake).toFixed(2)}`:"Выберите ставку"}</p></div>
    </div>
    <div className="upgrade-legend"><span><i/>Успех</span><span><i/>Неудача</span></div>
    <div className="upgrade-source-tabs" role="group" aria-label="Источник ставки">
      <button type="button" className={sourceMode==="gift"?"active":""} aria-pressed={sourceMode==="gift"} disabled={spinning} onClick={()=>changeMode("gift")}><Gift size={16}/> NFT</button>
      <button type="button" className={sourceMode==="stars"?"active":""} aria-pressed={sourceMode==="stars"} disabled={spinning} onClick={()=>changeMode("stars")}><CurrencyIcon/> Звёзды</button>
    </div>
    <div className="upgrade-picks">
      {sourceMode==="gift"?<button className="pick-card pick-card-button" disabled={spinning} onClick={()=>setPicker("source")}>
        <span>Твой подарок</span>
        {sourceGift?<><GiftImage gift={sourceGift}/><b>{sourceGift.name}</b><StarPrice value={sourceGift.price_stars}/></>:<div className="pick-empty"><Plus size={22}/><b>Выбрать</b></div>}
      </button>:<div className="pick-card upgrade-stars-card"><span>Ставка звёздами</span><div className="upgrade-stars-input"><CurrencyIcon/><input aria-label="Ставка звёздами" inputMode="numeric" value={starAmount} maxLength={7} disabled={spinning} onChange={e=>{setStarAmount(e.target.value.replace(/[^0-9]/g,""));setTargetId("");resetSelection();}}/></div><small>От 100 ⭐</small><small className={!starValid?"upgrade-invalid":""}>{stars>balance?"Недостаточно звёзд":`Баланс: ${fmt(balance)}`}</small></div>}
      <ArrowRight className="pick-arrow"/>
      <button className="pick-card pick-card-button" disabled={spinning||!stake} onClick={()=>setPicker("target")}>
        <span>Хочу получить</span>
        {target?<><GiftImage gift={target}/><b>{target.name}</b><StarPrice value={target.price_stars}/></>:<div className="pick-empty"><Plus size={22}/><b>Выбрать цель</b></div>}
      </button>
    </div>
    <div className="upgrade-quick"><span>Быстрый выбор цели</span><div>{[2,3,4,10].map(x=><button key={x} disabled={spinning||!stake||!targets.some(g=>g.price_stars>=stake*x)} onClick={()=>quickTarget(x)}>x{x}</button>)}</div></div>
    <Button disabled={spinning||!stake||!target||!ready||!!outcome} onClick={run}>{spinning?"Идёт апгрейд…":sourceMode==="stars"&&stake?`Улучшить за ${fmt(stake)} ⭐`:"Улучшить подарок"}</Button>
    {target&&!ready&&!spinning&&!outcome&&<button type="button" className="text-action" onClick={()=>setPreviewVersion(v=>v+1)}>Обновить шанс</button>}
    {sourceMode==="gift"&&!inventory.length&&<div className="empty-state"><Gift size={28}/><b>Инвентарь пуст</b><span>Выбери ставку звёздами или получи подарок</span></div>}
    <AnimatePresence>
      {picker && <Modal onClose={()=>setPicker(null)}>
        <div className="upgrade-picker">
          <div className="modal-heading">{picker==="source"?"Выбери свой подарок":"Выбери цель"}</div>
          <div className="upgrade-picker-grid">
            {selectable.map(({id,gift})=><button key={id} className={`upgrade-picker-item ${picker==="source"&&sourceUid===id||picker==="target"&&targetId===id?"selected":""}`} onClick={()=>{
                resetSelection();if(picker==="source"){setSourceUid(id);setTargetId("");}else setTargetId(id);setPicker(null);
              }}><GiftImage gift={gift}/><b>{gift.name}</b><StarPrice value={gift.price_stars}/></button>)}
          </div>
          {picker==="target"&&!targets.length&&<div className="empty-state">Для этой ставки нет цели с базовым шансом до 75%. Выбери другую ставку.</div>}
          {picker==="source"&&!inventory.length&&<div className="empty-state">В инвентаре пока нет подарков</div>}
        </div>
      </Modal>}
      {outcome && <Modal onClose={clearResult}>
        <div className={`upgrade-result ${outcome.success?"success":"failure"}`}>
          {outcome.success&&<ConfettiBurst/>}
          {outcome.success?<CheckCircle2 size={48}/>:<XCircle size={48}/>}
          <h2>{outcome.success?"Апгрейд успешен!":outcome.stars!==undefined?"Ставка проиграна":"Подарок сгорел"}</h2>
          <div className="upgrade-result-gifts">
            <div>{outcome.source?<><GiftImage gift={outcome.source}/><small>{outcome.source.name}</small></>:<><div className="upgrade-result-star"><CurrencyIcon/></div><small>{fmt(outcome.stars||0)} ⭐</small></>}</div>
            <ArrowRight/>
            <div className={!outcome.success?"burning-gift":""}>
              <GiftImage gift={outcome.success?outcome.target:(outcome.source||outcome.target)}/>
              <small>{outcome.success?outcome.target.name:outcome.stars!==undefined?"Не получен":"Подарок сгорел"}</small>
              {!outcome.success&&<span className="burning-embers">✦　·　✦　·　✦</span>}
            </div>
          </div>
          <p className={!outcome.success?"burning-caption":""}>{outcome.success?`Новый подарок добавлен в инвентарь · шанс ${Math.round(outcome.chance*100)/100}%`:`Шанс был ${Math.round(outcome.chance*100)/100}%. ${outcome.stars!==undefined?"Звёзды списаны.":"Исходный подарок сгорел."}`}</p>
          <Button onClick={clearResult}>Продолжить</Button>
        </div>
      </Modal>}
    </AnimatePresence>
  </div>;
}
function CrashScreen({balance,setBalance,token,onToast}:{balance:number;setBalance:React.Dispatch<React.SetStateAction<number>>;token:string;onToast:(s:string)=>void}) {
  const [bet,setBet]=useState(25);
  const [game,setGame]=useState<CrashState|null>(null);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [betModalOpen,setBetModalOpen]=useState(false);
  const [autoCashout,setAutoCashout]=useState(false);
  const [autoCashoutAt,setAutoCashoutAt]=useState(1.5);
  const autoCashoutLock=useRef(false);
  const countdownVideoRef=useRef<HTMLVideoElement|null>(null);
  const flightVideoRef=useRef<HTMLVideoElement|null>(null);
  const explosionVideoRef=useRef<HTMLVideoElement|null>(null);
  const videoPhaseKeyRef=useRef("");
  const videoGenerationRef=useRef(0);
  const refresh=async()=>{
    if(!token)return;
    try {
      const state=await api<CrashState>("/api/crash/state");
      setGame(state);setBalance(state.balance);
    } catch(e:any) { onToast("Не удалось обновить состояние игры: "+e.message); }
    finally {setLoading(false);}
  };
  useEffect(()=>{
    if(!token){setLoading(false);return;}
    refresh();
    const id=window.setInterval(refresh,850);
    return()=>window.clearInterval(id);
  },[token]);
  useEffect(()=>{
    if(!game)return;
    const phaseKey=`${game.round_id}:${game.phase}`;
    if(videoPhaseKeyRef.current===phaseKey)return;
    videoPhaseKeyRef.current=phaseKey;
    const generation=++videoGenerationRef.current;
    const videos=[countdownVideoRef.current,flightVideoRef.current,explosionVideoRef.current];
    videos.forEach(video=>{
      if(!video)return;
      video.pause();
      try{video.currentTime=0;}catch{}
    });
    const playFrom=(video:HTMLVideoElement|null,seekTo:number,rate=1)=>{
      if(!video)return;
      const start=()=>{
        if(videoGenerationRef.current!==generation)return;
        const duration=Number.isFinite(video.duration)?video.duration:0;
        const safeEnd=duration>0?Math.max(0,duration-0.04):seekTo;
        const target=Math.min(safeEnd,Math.max(0,seekTo));
        video.playbackRate=rate;
        if(duration>0&&seekTo>=duration-0.04){
          video.currentTime=safeEnd;
          video.pause();
          return;
        }
        video.currentTime=target;
        const playing=video.play();
        if(playing&&typeof playing.catch==="function")playing.catch(()=>{});
      };
      if(video.readyState>=1)start();
      else video.addEventListener("loadedmetadata",start,{once:true});
    };
    if(game.phase==="betting"){
      const elapsed=Math.min(5,Math.max(0,Number(game.betting_elapsed??(5-game.countdown))));
      const countdownDuration=7.533333;
      playFrom(countdownVideoRef.current,elapsed/5*countdownDuration,countdownDuration/5);
    }else if(game.phase==="running"){
      const elapsed=Math.max(0,Math.log(Math.max(1,game.multiplier))/0.14);
      playFrom(flightVideoRef.current,elapsed,1);
    }else if(game.phase==="crashed"){
      playFrom(explosionVideoRef.current,Math.max(0,Number(game.crash_elapsed||0)),1);
    }
  },[game?.round_id,game?.phase]);
  const freezeVideo=(event:React.SyntheticEvent<HTMLVideoElement>)=>{
    const video=event.currentTarget;
    video.pause();
    if(Number.isFinite(video.duration)&&video.duration>0){
      try{video.currentTime=Math.max(0,video.duration-0.04);}catch{}
    }
  };
  const placeBet=async()=>{
    if(!token){onToast("Подключи Telegram-профиль, чтобы поставить ставку");return;}
    if(bet<25||bet>balance){onToast("Ставка минимум 25 ⭐ и не больше баланса");return;}
    setBusy(true);
    try {
      const result:any=await api("/api/crash/bet",{amount:bet});
      setBalance(result.balance);setBetModalOpen(false);await refresh();tap();
    } catch(e:any){onToast("Ставка не принята: "+e.message);}
    finally{setBusy(false);}
  };
  const cashout=async()=>{
    if(!token)return;
    setBusy(true);
    try {
      const result:any=await api("/api/crash/cashout",{});
      setBalance(result.balance);await refresh();
      onToast(`Забрал ${fmt(result.payout)} ⭐ · x${Number(result.multiplier).toFixed(2)}`);tap();
    } catch(e:any){onToast("Не удалось забрать ставку: "+e.message);await refresh();}
    finally{setBusy(false);}
  };
  const myBet=game?.my_bet;
  const canBet=!!game&&game.phase==="betting"&&!myBet;
  const canCashout=!!game&&game.phase==="running"&&myBet?.status==="pending";
  useEffect(()=>{
    if(!autoCashout||!canCashout||!game||game.multiplier<autoCashoutAt||autoCashoutLock.current)return;
    autoCashoutLock.current=true;
    cashout().finally(()=>{autoCashoutLock.current=false;setAutoCashout(false);});
  },[autoCashout,autoCashoutAt,game?.multiplier,game?.phase,myBet?.status]);
  return <div className="page-stack crash-page">
    <div className="page-title"><h1>Краш</h1><p>Забери выигрыш до того, как облако лопнет.</p></div>
    <div className={`crash-scene crash-scene-${game?.phase||"loading"}`}>
      <div className="crash-video-stage" aria-hidden="true">
        <video ref={countdownVideoRef} className={`crash-video ${game?.phase==="betting"?"is-active":""}`} src="/assets/crash-countdown.mp4" muted playsInline preload="auto" onEnded={freezeVideo}/>
        <video ref={flightVideoRef} className={`crash-video ${game?.phase==="running"?"is-active":""}`} src="/assets/crash-flight.mp4" muted playsInline preload="auto" onEnded={freezeVideo}/>
        <video ref={explosionVideoRef} className={`crash-video ${game?.phase==="crashed"?"is-active":""}`} src="/assets/crash-explosion.mp4" muted playsInline preload="auto" onEnded={freezeVideo}/>
      </div>
      {game&&game.phase!=="betting"&&<div className={`crash-mult ${game.phase==="crashed"?"crash-busted":""}`}>
        {game.phase==="crashed"?`КРАШ x${Number(game.crash_at||1).toFixed(2)}`:`x${game.multiplier.toFixed(2)}`}
      </div>}
      {loading&&!game&&<div className="crash-mult">Подключаемся…</div>}
      {!loading&&!game&&<div className="crash-mult">Игра недоступна</div>}
      <div className="crash-phase-label">{game?.phase==="betting"?"Приём ставок":game?.phase==="running"?"Самолёт в полёте":game?.phase==="crashed"?"Раунд завершён":"Ожидание"}</div>
      <div className="crash-history"><span>Раунд #{game?.round_id||"—"}</span><span>{game?.players.length||0} игроков</span></div>
    </div>
    <div className="crash-players-panel">
      <div className="crash-table-head"><b>Пользователь</b><b>Коэффициент</b></div>
      <AnimatePresence initial={false}>
        {game?.players.map(player=><motion.div className="crash-player-row" key={`${game.round_id}-${player.tg_id}`} initial={{opacity:0,y:12}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-8}} layout>
          <div className="crash-player-avatar">{player.photo_url?<img src={player.photo_url} alt=""/>:(player.display_name||"И").replace("@","").slice(0,1).toUpperCase()}</div>
          <div className="crash-player-copy"><b>{player.display_name}</b><strong><CurrencyIcon/>{fmt(player.amount)}</strong></div>
          <div className={`crash-player-result ${player.status==="cashed"?"won":player.status==="lost"?"lost":""}`}>
            {player.status==="cashed"?<>x{Number(player.cashout_multiplier||1).toFixed(2)} <CheckCircle2 size={16}/></>:
             player.status==="lost"?<>x <XCircle size={16}/></>:
             game?.phase==="running"?`x${game.multiplier.toFixed(2)}`:"x1.00"}
          </div>
        </motion.div>)}
      </AnimatePresence>
      {(!game?.players||game.players.length===0)&&<div className="crash-no-players">Пока никто не поставил. Будь первым.</div>}
    </div>
    <div className="bet-panel crash-action-panel">
      <div className="crash-my-bet-summary"><span>Твоя ставка</span><strong><CurrencyIcon/>{fmt(myBet?.amount||bet)}</strong></div>
      {canCashout ? <Button disabled={busy} onClick={cashout}>Забрать x{game!.multiplier.toFixed(2)}</Button> :
       canBet ? <Button disabled={busy} onClick={()=>setBetModalOpen(true)}>Поставить ставку</Button> :
       <Button disabled onClick={()=>{}}>{myBet?.status==="cashed"?"Ставка забрана":myBet?.status==="lost"?"Ставка проиграна":game?.phase==="running"?"Приём ставок закрыт":game?.phase==="crashed"?"Следующий раунд скоро":"Ожидание игры"}</Button>}
      {myBet&&<div className={`my-bet-status ${myBet.status==="cashed"?"won":myBet.status==="lost"?"lost":""}`}>
        {myBet.status==="cashed"?`Ты забрал x${Number(myBet.cashout_multiplier||1).toFixed(2)}`:myBet.status==="lost"?"Ты не успел забрать ставку":"Твоя ставка участвует в раунде"}
      </div>}
    </div>
    <AnimatePresence>
      {betModalOpen&&<Modal onClose={()=>setBetModalOpen(false)}>
        <div className="crash-bet-modal">
          <div className="crash-bet-title">Новая ставка</div>
          <div className="crash-bet-amount"><input type="number" min="25" max={balance} value={bet} onChange={e=>setBet(Math.max(0,Number(e.target.value)||0))}/><CurrencyIcon/></div>
          <div className="quick-amounts crash-bet-quick">{[100,500,2500].map(x=><button key={x} onClick={()=>setBet(v=>Math.min(balance,v+x))}>+ {fmt(x)}</button>)}</div>
          <small className="crash-bet-min">Минимальная ставка — 25 ⭐</small>
          <label className="auto-cashout-row"><input type="checkbox" checked={autoCashout} onChange={e=>setAutoCashout(e.target.checked)}/><span>Авто-вывод</span><strong>x{autoCashoutAt.toFixed(2)}</strong></label>
          <div className="auto-cashout-slider"><input type="range" min="1.1" max="10" step="0.1" value={autoCashoutAt} disabled={!autoCashout} onChange={e=>setAutoCashoutAt(Number(e.target.value))}/></div>
          <Button kind="white" disabled={busy||bet<25||bet>balance} onClick={placeBet}>{busy?"Отправляем…":"Отправить ставку"}</Button>
        </div>
      </Modal>}
    </AnimatePresence>
  </div>;
}
function MinesScreen({balance,setBalance,token,onToast}:{balance:number;setBalance:React.Dispatch<React.SetStateAction<number>>;token:string;onToast:(s:string)=>void}) {
  const lock=useRef(false);
  const [busy,setBusy]=useState(false);
  const startRequest=()=>{if(lock.current)return false;lock.current=true;setBusy(true);return true;};
  const endRequest=()=>{lock.current=false;setBusy(false);};
  const [size,setSize]=useState(5);
  const [mineCount,setMineCount]=useState(4);
  const [bet,setBet]=useState(100);
  const [started,setStarted]=useState(false);
  const [gameId,setGameId]=useState<number|null>(null);
  const [mineSet,setMineSet]=useState<number[]>([]);
  const [opened,setOpened]=useState<number[]>([]);
  const [lost,setLost]=useState(false);
  const [multiplier,setMultiplier]=useState(1);
  useEffect(()=>{
    if(!token)return;
    api<any>("/api/mines/active").then(({game})=>{
      if(game){
        setGameId(game.id);setSize(game.grid_size);setMineCount(game.mine_count);
        setBet(game.bet);setOpened(game.opened||[]);setMultiplier(game.multiplier||1);
        setStarted(true);setLost(false);
      }
    }).catch(()=>{});
  },[token]);
  const safe=opened.length;
  const start=async()=>{
    if(!token){onToast("Открой бота заново в Telegram");return;}
    if(bet<25||bet>balance){onToast("Ставка минимум 25 ⭐ и не больше баланса");return;}
    if(!startRequest())return;
    try{
      const res:any=await api("/api/mines/start",{bet,grid_size:size,mine_count:mineCount});
      setGameId(res.game_id);setBalance(res.balance);setMineSet([]);setOpened([]);
      setMultiplier(1);setLost(false);setStarted(true);tap();
    }catch(e:any){onToast("Не удалось начать игру: "+e.message);}finally{endRequest();}
  };
  const reveal=async(i:number)=>{
    if(!started||opened.includes(i)||lost)return;
    if(token&&gameId){
      if(!startRequest())return;
      try{
        const res:any=await api(`/api/mines/${gameId}/reveal`,{cell_index:i});
        if(res.hit_mine){
          setLost(true);setStarted(false);setMineSet(res.mines||[]);setGameId(null);
          onToast("Попалась мина! Ставка потеряна.");
        } else {
          setOpened(res.opened||[]);setMultiplier(res.multiplier||1);tap();
        }
      }catch(e:any){onToast("Не удалось открыть клетку: "+e.message);}finally{endRequest();}
      return;
    }
    onToast("Активная игра не найдена на сервере");
  };
  const cashout=async()=>{
    if(!started||!opened.length)return;
    if(token&&gameId){
      if(!startRequest())return;
      try{
        const res:any=await api(`/api/mines/${gameId}/cashout`,{});
        setBalance(res.balance);setStarted(false);setGameId(null);
        onToast(`Забрал ${fmt(res.payout)} ⭐ · x${Number(res.multiplier).toFixed(2)}`);tap();
      }catch(e:any){onToast("Не удалось забрать выигрыш: "+e.message);}finally{endRequest();}
      return;
    }
    onToast("Активная игра не найдена на сервере");
  };
  const reset=()=>{setStarted(false);setGameId(null);setOpened([]);setMineSet([]);setLost(false);setMultiplier(1);};
  return <div className="page-stack">
    <div className="page-title"><h1>Мины</h1><p>Открывай безопасные клетки и увеличивай множитель</p></div>
    <div className="mines-board" style={{gridTemplateColumns:`repeat(${size},1fr)`}}>
      {Array.from({length:size*size},(_,i)=><motion.button whileTap={{scale:.94}} key={i} className={`mine-cell ${opened.includes(i)?"safe":""} ${lost&&mineSet.includes(i)?"mine":""}`} onClick={()=>reveal(i)} disabled={busy||!started||opened.includes(i)||lost}>
        {opened.includes(i)?<Gift size={20}/>:lost&&mineSet.includes(i)?<Bomb size={21}/>:<span>?</span>}
      </motion.button>)}
    </div>
    <div className="bet-panel">
      <div className="control-row"><b>Поле</b><div className="segmented">{[3,5,7].map(x=><button className={size===x?"active":""} onClick={()=>{if(!started&&!busy){setSize(x);setMineCount(Math.max(4,Math.min(mineCount,x*x-1)));}}} key={x}>{x}×{x}</button>)}</div></div>
      <div className="control-row"><b>Количество мин</b><strong>{mineCount}</strong></div>
      <input className="range" type="range" min="4" max={size*size-1} value={mineCount} disabled={started||busy} onChange={e=>setMineCount(Number(e.target.value))}/>
      <div className="control-row"><label>Ставка</label><strong>{bet} ⭐</strong></div>
      <input className="amount-input" type="number" min="25" value={bet} disabled={started||busy} onChange={e=>setBet(Number(e.target.value))}/>
      <div className="mines-stats"><span>Безопасно: <b>{safe}</b></span><span>Множитель: <b>x{multiplier}</b></span></div>
      {!started?<Button disabled={busy} onClick={lost?reset:start}>{lost?"Новая игра":"Начать игру"}</Button>:<Button onClick={cashout} disabled={busy||!opened.length}>Забрать {fmt(bet*multiplier)} ⭐</Button>}
    </div>
    <div className="info-note">Минимум 4 мины. Чем больше мин и открытых безопасных клеток, тем выше множитель. Результат проверяется сервером.</div>
  </div>;
}

function AdminScreen({onBack,token,onToast,ownId,onRefresh}:{onBack:()=>void;token:string;onToast:(s:string)=>void;ownId:string|number;onRefresh:()=>Promise<void>}) {
  const {gifts}=React.useContext(CatalogContext);
  const [tgId,setTgId]=useState("");
  const [adminBusy,setAdminBusy]=useState(false);
  const [amount,setAmount]=useState("1000");
  const [ratingLevel,setRatingLevel]=useState("2");
  const [giftId,setGiftId]=useState(gifts[0]?.id||"");
  const [reason,setReason]=useState("");
  const [action,setAction]=useState("balance");
  const [query,setQuery]=useState("");
  const [found,setFound]=useState<any[]>([]);
  const [stats,setStats]=useState<any>(null);
  const [withdrawals,setWithdrawals]=useState<any[]>([]);
  const loadWithdrawals=async()=>{
    if(!token){onToast("Сначала подключи backend");return;}
    try{setWithdrawals(await api<any[]>("/api/admin/withdrawals",undefined,"GET"));}
    catch(e:any){onToast("Заявки: "+e.message);}
  };
  const updateWithdrawal=async(id:number,status:string)=>{
    try{await api(`/api/admin/withdrawals/${id}/status`,{status});await loadWithdrawals();onToast("Статус заявки обновлён");}
    catch(e:any){onToast("Не удалось обновить заявку: "+e.message);}
  };
  const searchUsers=async()=>{
    if(!token){onToast("Сначала подключи backend");return;}
    try{const rows=await api<any[]>(`/api/admin/users?q=${encodeURIComponent(query.trim())}`,undefined,"GET");setFound(rows);if(!rows.length)onToast("Пользователь не найден");}
    catch(e:any){onToast("Поиск: "+e.message);}
  };
  const loadStats=async()=>{
    if(!token){onToast("Сначала подключи backend");return;}
    try{setStats(await api<any>("/api/admin/stats",undefined,"GET"));}
    catch(e:any){onToast("Статистика: "+e.message);}
  };
  const doAction=async()=>{
    if(!token){onToast("Подключи backend и добавь свой Telegram ID в ADMIN_TG_IDS");return;}
    if(adminBusy)return;
    if(!/^\d+$/.test(tgId.trim())){onToast("Введите числовой Telegram ID");return;}
    if(action==="balance"&&(!Number.isSafeInteger(Number(amount))||!Number(amount))){onToast("Введите ненулевое целое число звёзд");return;}
    if(action==="rating"&&(!/^\d+$/.test(ratingLevel)||Number(ratingLevel)<1||Number(ratingLevel)>99)){onToast("Введите уровень от 1 до 99");return;}
    setAdminBusy(true);
    try {
      if(action==="balance")await api(`/api/admin/users/${tgId}/balance`,{amount:Number(amount),reason});
      if(action==="ban")await api(`/api/admin/users/${tgId}/ban`,{banned:true,reason});
      if(action==="unban")await api(`/api/admin/users/${tgId}/ban`,{banned:false,reason});
      if(action==="gift")await api(`/api/admin/users/${tgId}/gift`,{gift_id:giftId});
      if(action==="rating"||action==="rating-reset"){
        const result=await api<{rating:ProfileRating}>(`/api/admin/users/${tgId}/rating`,{level:action==="rating"?Number(ratingLevel):null,reason});
        setFound(old=>old.map(u=>String(u.tg_id)===tgId.trim()?{...u,rating:result.rating}:u));
      }
      onToast("Действие выполнено");setReason("");
      await onRefresh().catch(()=>onToast("Действие выполнено. Обновите профиль для загрузки баланса."));
    } catch(e:any){onToast("Ошибка: "+e.message);} finally {setAdminBusy(false);}
  };
  return <div className="page-stack">
    <div className="page-title"><h1>Админ-панель</h1><p>Управление пользователями и балансами</p></div>
    <div className="admin-warning"><Shield size={19}/> Доступ к действиям проверяется на сервере по Telegram ID администратора.</div>
    <div className="admin-form">
      <label>Поиск пользователя по Telegram ID или username</label>
      <div className="admin-search-row"><input value={query} onChange={e=>{setQuery(e.target.value);setFound([]);setTgId("");}} onKeyDown={e=>{if(e.key==="Enter")void searchUsers();}} placeholder="ID или @username"/><button className="admin-search-btn" onClick={searchUsers}><Search size={17}/></button></div>
      {found.map(u=><button key={u.tg_id} className="admin-user-result" onClick={()=>setTgId(String(u.tg_id))}><span><b>{u.first_name||u.username||u.tg_id}</b><small>@{u.username||"без username"} · ID {u.tg_id}{isProfileRating(u.rating)?` · Уровень ${u.rating.level}`:""}</small></span><strong>{fmt(u.balance)} ⭐</strong></button>)}
      <Button kind="ghost" onClick={loadStats}>Обновить статистику</Button>
      {stats&&<div className="admin-stats"><span>Пользователи <b>{stats.users}</b></span><span>Предметы <b>{stats.inventory_items}</b></span><span>Начислено <b>{fmt(stats.credited_stars)} ⭐</b></span><span>Списано <b>{fmt(stats.spent_stars)} ⭐</b></span></div>}
    </div>
    <div className="admin-form">
      <div className="section-row"><b>Заявки на вывод</b><button className="admin-search-btn" onClick={loadWithdrawals}><RotateCcw size={16}/></button></div>
      {withdrawals.map(w=><div className="admin-withdrawal" key={w.id}>
        <div><b>#{w.id} · {w.username?"@"+w.username:w.first_name||w.tg_id}</b><small>{w.asset_type==="stars"?`${fmt(w.amount||0)} ⭐`:(w.gift_name||"NFT-подарок")} · {prettyDate(w.submitted_at)}</small><small>Получатель: {w.destination}</small><small>Статус: {w.status}</small></div>
        <div className="admin-withdrawal-actions">
          <button onClick={()=>updateWithdrawal(w.id,"processing")}>В работу</button>
          <button onClick={()=>updateWithdrawal(w.id,"paid")}>Выполнено вручную</button>
          <button onClick={()=>updateWithdrawal(w.id,"rejected")}>Отклонить</button>
        </div>
      </div>)}
      {!withdrawals.length&&<span className="muted">Нажми обновить, чтобы загрузить заявки.</span>}
    </div>
    <div className="admin-form">
      <button className="admin-self" onClick={()=>setTgId(String(ownId))}>Подставить мой ID: {ownId}</button>
      <label>Telegram ID пользователя</label><input aria-label="Telegram ID пользователя" inputMode="numeric" value={tgId} onChange={e=>setTgId(e.target.value)} placeholder="Например 123456789"/>
      <label>Действие</label><select value={action} onChange={e=>setAction(e.target.value)}><option value="balance">Начислить / списать ⭐</option><option value="gift">Выдать NFT</option><option value="rating">Установить уровень рейтинга</option><option value="rating-reset">Вернуть автоматический рейтинг</option><option value="ban">Заблокировать</option><option value="unban">Разблокировать</option></select>
      {action==="balance"&&<><label>Сумма (положительная — выдать, отрицательная — списать)</label><input type="number" value={amount} onChange={e=>setAmount(e.target.value)}/></>}
      {action==="rating"&&<><label htmlFor="admin-rating-level">Уровень (1–99)</label><input id="admin-rating-level" type="number" min="1" max="99" step="1" value={ratingLevel} onChange={e=>setRatingLevel(e.target.value)}/><small className="rating-admin-note">Назначает начало выбранного уровня. Реальные расходы и баланс не меняются.</small></>}
      {action==="rating-reset"&&<small className="rating-admin-note">Удаляет ручную корректировку из расчёта. Уровень снова определяется фактическими расходами.</small>}
      {action==="gift"&&<><label>Подарок</label><select value={giftId} onChange={e=>setGiftId(e.target.value)}>{gifts.map(g=><option key={g.id} value={g.id}>{g.name} · {g.price_stars} ⭐</option>)}</select></>}
      <label>Причина / комментарий</label><input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Служебная заметка"/>
      <Button onClick={doAction} disabled={adminBusy}>{adminBusy?"Выполняем…":"Выполнить действие"}</Button>
    </div>
    <div className="info-note">Все административные операции записываются в журнал. Не выдавай доступ по username — только по Telegram ID.</div>
  </div>;
}
