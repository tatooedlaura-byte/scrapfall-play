// Device-local, run-scoped telemetry. No network or identifiers.
export function createTelemetry(clock=()=>Date.now()) {
  let data=null, session=null;
  const add=(obj,key,n=1)=>{obj[key]=(obj[key]||0)+n};
  const stamp=()=>({at:data.play_seconds,wall:Math.max(0,(clock()-data.started_at)/1000)});
  function init(saved,baseline=null){
    let valid=saved?.version===1&&Number.isFinite(saved.started_at)&&Number.isFinite(saved.play_seconds)&&['sources','spending','region_seconds','activity_seconds','mineral_seconds','counters','first'].every(k=>saved[k]&&typeof saved[k]==='object'&&!Array.isArray(saved[k]))&&Array.isArray(saved.milestones)&&Array.isArray(saved.sessions);
    data=valid?JSON.parse(JSON.stringify(saved)):{version:1,started_at:clock(),play_seconds:0,away_seconds:0,partial_run:!!baseline,baseline,sources:{},spending:{},region_seconds:{},activity_seconds:{},mineral_seconds:{},counters:{},first:{},milestones:[],sessions:[],sessions_total:0,dropped_events:0};
    data.away_seconds??=0;   // older runs predate the idle clock
    session=null;return data;
  }
  function event(kind,label,once=false){if(!data)return;let key=kind+':'+label;if(once&&data.first[key])return;let entry={kind,label,...stamp()};if(once)data.first[key]=entry;data.milestones.push(entry);if(data.milestones.length>1500){data.milestones.shift();data.dropped_events++}}
  function source(bucket,mineral,amount){if(!data||amount<=0)return;data.sources[bucket]??={};add(data.sources[bucket],mineral,amount)}
  function spend(label,cost,names){if(!data)return;data.spending[label]??={};cost.forEach((n,i)=>{if(n)add(data.spending[label],names[i],n)});event('bought',label,true)}
  function count(key,n=1){if(data)add(data.counters,key,n)}
  // Time the window was open but nobody was playing. Kept apart from
  // play_seconds so a balance pass reads hands-on time, not wall clock.
  function away(dt){if(data)data.away_seconds+=Math.max(0,Math.min(dt,2))}
  function begin(){if(!data||session)return;session={started:clock(),play_seconds:0,last_observed:clock(),end_reason:'not observed'};data.sessions.push(session);data.sessions_total++;if(data.sessions.length>200)data.sessions.shift()}
  function end(reason){if(!session)return;session.ended=clock();session.end_reason=reason;session=null}
  function tick(dt,region,activity,mineral){if(!data)return;begin();dt=Math.max(0,Math.min(dt,2));data.play_seconds+=dt;add(data.region_seconds,region,dt);add(data.activity_seconds,activity,dt);if(mineral)add(data.mineral_seconds,mineral,dt);session.play_seconds+=dt;session.last_observed=clock();session.region=region;session.activity=activity;}
  function report(state){let total=Object.values(data.sources).reduce((s,b)=>s+Object.values(b).reduce((a,n)=>a+n,0),0);let pairs=Object.entries(data.first).filter(([k])=>k.startsWith('bought:')).map(([,b])=>{let a=data.first['affordable:'+b.label];return {label:b.label,affordable_at:a?.at??null,bought_at:b.at,decision_seconds:a?Math.max(0,b.at-a.at):null}});return {game:'Scrapfall · Kestrel',exported_at:clock(),definitions:{time:'Hands-on seconds: the window visible AND played within the last 20 seconds, or mining, flying or building. Time the window sat open untouched is counted separately as away_seconds. Long suspended frames capped at 2 seconds.',wall:'Seconds since telemetry began for this run.',income:'Hand mining is counted into the pack. Moving it into ship storage is not counted twice. Helpers counted on delivery; offline income separate.',affordability:'First sufficient ship balance after progression prerequisites; does not require standing at ship. Earlier affordability in an existing save is unknown.',sessions:'Visibility changes split sessions. An unobserved end means the browser closed without a final event; last_observed is the last heartbeat.',scope:'Only mechanics present in this 3D build. No timing-minigame misses, vents, colony or smelter metrics.',limits:'Last 1,500 events and 200 sessions retained; cumulative totals and first milestones retained.'},source_shares:Object.fromEntries(Object.entries(data.sources).map(([k,v])=>[k,total?Object.values(v).reduce((a,n)=>a+n,0)/total:0])),affordable_vs_bought:pairs,current:state,telemetry:JSON.parse(JSON.stringify(data))}}
  return {init,event,source,spend,count,away,begin,end,tick,report,get data(){return data}};
}
