import React, { useEffect, useRef, useState } from "react";
import { api } from "../api";

type Tier = "normal" | "boosted" | "super";
type CaseOdds = {case_id:string;name:string;win_chance_pct:string;rtp_pct:string};
type ActiveQuote = {quote_id:string;case_id:string;tier:Tier;expires_at:number;count:number;win_chance_pct:string};
type LuckUser = {tg_id:number;username:string|null;first_name:string|null;photo_url:string|null;tier:Tier;tier_label:string;cases:CaseOdds[];active_quotes:ActiveQuote[]};
type Simulation = {tier:Tier;count:number;win_chance_pct:string;observed_win_pct:number;items:{outcome_id:string;chance_pct:string}[];frequencies:{outcome_id:string;count:number;frequency_pct:number}[]};

export function PartnerLuck({onToast}:{onToast:(message:string)=>void}) {
  const [query,setQuery]=useState("");
  const [user,setUser]=useState<LuckUser|null>(null);
  const [error,setError]=useState("");
  const [searching,setSearching]=useState(false);
  const [busy,setBusy]=useState(false);
  const [caseId,setCaseId]=useState("");
  const [simulation,setSimulation]=useState<Simulation|null>(null);
  const seq=useRef(0);
  const timerRef=useRef<number|undefined>(undefined);
  const runLookup=async(value:string)=>{
    window.clearTimeout(timerRef.current);
    const n=++seq.current;
    setUser(null);setSimulation(null);setError("");
    if(!value.trim()){setSearching(false);return;}
    setSearching(true);
    try{
      const rows=await api<LuckUser[]>(`/api/admin/users/resolve?q=${encodeURIComponent(value.trim())}`);
      if(n!==seq.current)return;
      if(rows.length!==1){setError(rows.length?"Найдено несколько аккаунтов. Укажите точный Telegram ID.":"Пользователь не найден.");return;}
      setUser(rows[0]);setCaseId(rows[0].cases[0]?.case_id||"");
    }catch(e:any){if(n===seq.current)setError(e.message);}
    finally{if(n===seq.current)setSearching(false);}
  };
  useEffect(()=>{
    ++seq.current;setUser(null);setSimulation(null);setError("");
    if(!query.trim()){setSearching(false);return;}
    setSearching(true);
    timerRef.current=window.setTimeout(()=>void runLookup(query),400);
    return()=>{window.clearTimeout(timerRef.current);++seq.current;};
  },[query]);
  const changeTier=async(tier:Tier)=>{
    if(!user||searching||busy||user.tier===tier)return;
    setBusy(true);setSimulation(null);
    try{const changed=await api<LuckUser>(`/api/admin/users/${user.tg_id}/luck`,{tier},"PATCH");setUser(changed);onToast("Партнёрский режим обновлён. Выданные квоты сохранены.");}
    catch(e:any){onToast("Не удалось изменить режим: "+e.message);}
    finally{setBusy(false);}
  };
  const runSimulation=async()=>{
    if(!user||!caseId||busy||searching)return;
    setBusy(true);setSimulation(null);
    try{setSimulation(await api<Simulation>(`/api/admin/users/${user.tg_id}/simulate`,{case_id:caseId}));}
    catch(e:any){onToast("Симуляция: "+e.message);}
    finally{setBusy(false);}
  };
  const tiers:{key:Tier;label:string}[]=[{key:"normal",label:"Среднее"},{key:"boosted",label:"Улучшенное"},{key:"super",label:"Супер"}];
  return <section className="admin-form partner-luck">
    <h2>Партнёрские шансы</h2>
    <small>Действующий режим, вероятности и стоимость всегда видны игроку до оплаты. Действует только на платные кейсы.</small>
    <label htmlFor="luck-user-search">Telegram ID или username</label>
    <div className="admin-search-row"><input id="luck-user-search" value={query} disabled={busy} onChange={e=>{++seq.current;setUser(null);setSearching(true);setQuery(e.target.value);}} onKeyDown={e=>{if(e.key==="Enter"&&!busy)void runLookup(query);}} placeholder="ID или @username"/><button type="button" className="admin-search-btn" disabled={busy||!query.trim()} onClick={()=>void runLookup(query)}>Найти</button></div>
    {searching&&<small role="status">Поиск…</small>}{error&&<small role="alert" className="luck-error">{error}</small>}
    {user&&<div className="luck-account"><div className="luck-avatar">{user.photo_url?<img src={user.photo_url} alt="" onError={e=>{e.currentTarget.style.display="none";}}/>:<span>{(user.first_name||user.username||"?").slice(0,1)}</span>}</div><div><b>{user.first_name||user.username||user.tg_id}</b><small>{user.username?"@"+user.username:"Без username"} · {user.tg_id}</small><small>{user.tier_label}</small></div></div>}
    <div className="luck-tiers">{tiers.map(t=><button type="button" key={t.key} disabled={!user||searching||busy} aria-pressed={user?.tier===t.key} className={user?.tier===t.key?"selected":""} onClick={()=>void changeTier(t.key)}>{t.label}</button>)}</div>
    {user&&<><div className="luck-case-list"><b>Текущие шансы на приз дороже ставки</b>{user.cases.map(c=><div key={c.case_id}><span>{c.name}</span><b>{c.win_chance_pct}%</b><small>RTP {c.rtp_pct}%</small></div>)}</div>
      <details className="luck-active-quotes"><summary>Активные квоты ({user.active_quotes.length})</summary>{user.active_quotes.map(q=><div key={q.quote_id}><span>{user.cases.find(c=>c.case_id===q.case_id)?.name||q.case_id} ×{q.count}</span><small>{q.tier} · {q.win_chance_pct}% · до {new Date(q.expires_at*1000).toLocaleTimeString("ru-RU")}</small></div>)}</details>
      <label htmlFor="luck-case">Кейс для симуляции</label><select id="luck-case" value={caseId} disabled={busy} onChange={e=>{setCaseId(e.target.value);setSimulation(null);}}>{user.cases.map(c=><option key={c.case_id} value={c.case_id}>{c.name}</option>)}</select>
      <button type="button" className="btn btn-primary" disabled={busy||!caseId} onClick={()=>void runSimulation()}>{busy?"Выполняем…":"Прогнать 10 000 виртуальных розыгрышей"}</button>
      {simulation&&<div className="luck-case-list"><b>Симуляция без списаний и призов</b><small>Ожидалось {simulation.win_chance_pct}% · Выпало {simulation.observed_win_pct.toFixed(2)}%</small>{simulation.frequencies.map(f=><div key={f.outcome_id}><span>{f.outcome_id}</span><b>{f.frequency_pct.toFixed(2)}%</b><small>{f.count} / {simulation.count}</small></div>)}</div>}
    </>}
  </section>;
}
