import { createTelemetry } from './telemetry.js';
import * as THREE from './three.module.js';
const $=id=>document.getElementById(id),scene=new THREE.Scene();scene.background=new THREE.Color('#10212e');scene.fog=new THREE.FogExp2('#10212e',.0006);
let renderer;try{renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});}catch(error){$('loading').innerHTML='<div style="text-align:center;max-width:420px;padding:30px;letter-spacing:0;line-height:1.7"><h2>3D graphics unavailable</h2><p>Kestrel needs WebGL. Enable graphics acceleration in your browser settings, then reload this page.</p></div>';throw error;}renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NeutralToneMapping;renderer.toneMappingExposure=1.0;$('viewport').append(renderer.domElement);
let nodePanel=false,watchConstruction=false,assemblyPreview=null,previewType=-1;const buildEffects=[];let flight=null,assemblyBody=0;const worlds=[],assemblers=[],navGrids=new Map();
function setHand(hand){hand=hand==='left'?'left':'right';$('game').dataset.hand=hand;$('hand-left').checked=hand==='left';$('hand-right').checked=hand==='right';try{localStorage.setItem('scrapfall-control-hand',hand)}catch{}}
let savedHand='right';try{savedHand=localStorage.getItem('scrapfall-control-hand')||'right'}catch{}setHand(savedHand);
$('hand-left').onchange=()=>setHand('left');$('hand-right').onchange=()=>setHand('right');
$('close-workshop').onclick=()=>{hudPanel='';basePanel=false;updateUI()};$('watch-build').onclick=()=>{watchConstruction=!watchConstruction;basePanel=false;updateUI()};
$('node-toggle').onclick=()=>{nodePanel=!nodePanel;updateUI()};
if(innerWidth<=650){let messages=$('mobile-messages');for(let id of ['meteor-status','discovery','toast'])messages.append($(id));}
if(typeof ResizeObserver!=='undefined')new ResizeObserver(entries=>{for(let entry of entries)$('game').style.setProperty('--footer-height',entry.contentRect.height+'px')}).observe(document.querySelector('footer'));
const camera=new THREE.PerspectiveCamera(43,innerWidth/innerHeight,.1,1200);scene.add(new THREE.HemisphereLight(0xcbeaff,0x2b3f48,1.8));const sun=new THREE.DirectionalLight(0xffebc7,2.6);sun.position.set(-20,40,15);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-34,right:34,top:34,bottom:-34,near:1,far:100});sun.shadow.bias=-.001;scene.add(sun);const rim=new THREE.DirectionalLight(0x70dbe1,1.15);rim.position.set(20,8,-25);scene.add(rim);
// Vesper lighting is evaluated on world geometry, including emissive ore and route lines.
// 2D reference: personal lamp 90, dropped tether 115, 30 tethers per region.
const vesperLights=[],VESPER_LIGHT_CAP=30,METEOR_LIGHT_RADIUS=4.6,METEOR_LIGHT_SLOTS=6,ASSEMBLY_LIGHT_RADIUS=7,SPROCKET_LIGHT_RADIUS=4.5,DROP_LIGHT_RADIUS=5.75;
const vesperLightUniforms={vesperDark:{value:0},vesperCenter:{value:new THREE.Vector3()},vesperLightCount:{value:0},vesperPools:{value:Array.from({length:38},()=>new THREE.Vector4())}};
const lightMaterials=new WeakSet();
function lightMaterial(material){
 if(lightMaterials.has(material))return material;lightMaterials.add(material);
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,vesperLightUniforms);
  shader.vertexShader='varying vec3 vesperWorldPosition;\n'+shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\nvesperWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader='varying vec3 vesperWorldPosition;\nuniform float vesperDark;\nuniform vec3 vesperCenter;\nuniform int vesperLightCount;\nuniform vec4 vesperPools[38];\n'+shader.fragmentShader;
  const end=shader.fragmentShader.lastIndexOf('}');
  shader.fragmentShader=shader.fragmentShader.slice(0,end)+`
   if (vesperDark > 0.5) {
    vec3 local = vesperWorldPosition - vesperCenter;
    vec3 surfacePoint = normalize(local) * ${18*2**.5};
    // Night is a property of this planet's surface, not of space. Anything beyond
    // the planet's shell - the scout in transit, other worlds - lights normally;
    // starting at 0.0 out there multiplied the ship to pure black mid-flight.
    float illumination = 1.0;
    if (length(local) < ${18*2**.5+12}) {
     illumination = 0.0;
     for (int i = 0; i < 38; i++) {
      if (i >= vesperLightCount) break;
      float d = distance(surfacePoint, vesperPools[i].xyz);
      illumination = max(illumination, 1.0 - smoothstep(vesperPools[i].w * 0.35, vesperPools[i].w, d));
     }
    }
    gl_FragColor.rgb *= illumination;
   }
  `+shader.fragmentShader.slice(end);
 };
 material.customProgramCacheKey=()=> 'vesper-light-pools-4';material.needsUpdate=true;return material;
}
function vesperIlluminated(n,body=activeRegion){return distance(n,player.n)<SPROCKET_LIGHT_RADIUS||vesperLights.some(l=>l.body===body&&distance(n,l.n)<DROP_LIGHT_RADIUS)}
function addVesperLight(n,body=activeRegion){let g=new THREE.Group();g.position.copy(ground(n,0,body));g.quaternion.setFromUnitVectors(UP,n);worlds[body].details.add(g);cyl(.06,.1,.65,'#b8c9de',g,0,.32,0);let bulb=mesh(new THREE.SphereGeometry(.14,8,6),'#b8e4ff',g);bulb.position.y=.72;bulb.material=mat('#b8e4ff',true);vesperLights.push({n:n.clone(),body,g})}
const lightsOn=body=>vesperLights.reduce((n,l)=>n+(l.body===body?1:0),0);
const darkBody=body=>!!regions[body]?.dark;
function dropVesperLight(){if(!darkBody(activeRegion)||flight||watchConstruction||lightsOn(activeRegion)>=VESPER_LIGHT_CAP)return;addVesperLight(player.n);saveGame();updateUI()}
function restoreVesperLights(saved){if(!Array.isArray(saved))return;for(let e of saved.slice(0,VESPER_LIGHT_CAP*3)){const a=Array.isArray(e)?e:(e&&e.n),body=Array.isArray(e)?3:THREE.MathUtils.clamp(Math.floor(e&&e.body),3,5);if(!Array.isArray(a)||a.length!==3||!a.every(Number.isFinite)||Math.hypot(...a)<.5)continue;if(lightsOn(body)>=VESPER_LIGHT_CAP)continue;addVesperLight(new THREE.Vector3(...a).normalize(),body)}}
function updateVesperLighting(dark){
 vesperLightUniforms.vesperDark.value=dark?1:0;
 if(!dark)return;
 vesperLightUniforms.vesperCenter.value.copy(worlds[activeRegion].center);
 const poolAt=(n,body=activeRegion)=>ground(n,0,body);
 {const q=poolAt(player.n);vesperLightUniforms.vesperPools.value[0].set(q.x,q.y,q.z,SPROCKET_LIGHT_RADIUS);}
 {let k=0;for(const l of vesperLights)if(l.body===activeRegion&&k<VESPER_LIGHT_CAP){const q=poolAt(l.n,l.body);vesperLightUniforms.vesperPools.value[++k].set(q.x,q.y,q.z,DROP_LIGHT_RADIUS)};let m=k;for(const d of meteorRocks)if(d.landed&&d.remaining>0&&d.region===activeRegion&&m-k<METEOR_LIGHT_SLOTS){const q=poolAt(d.n,d.region);vesperLightUniforms.vesperPools.value[++m].set(q.x,q.y,q.z,METEOR_LIGHT_RADIUS*(.86+.14*Math.sin(time*3.1+m*1.7)))};if(watchConstruction&&assemblyBody===activeRegion){const a=assemblers[assemblyBody].position.clone().normalize();const qa=poolAt(a);vesperLightUniforms.vesperPools.value[++m].set(qa.x,qa.y,qa.z,ASSEMBLY_LIGHT_RADIUS)}vesperLightUniforms.vesperLightCount.value=1+m};
 
}
let seed=241;const rand=()=>{seed=(seed*16807)%2147483647;return(seed-1)/2147483646};const materials={};function mat(c,glow=false){let key=c+glow;return materials[key]??=lightMaterial(new THREE.MeshStandardMaterial({color:c,roughness:.83,flatShading:true,...(glow?{emissive:c,emissiveIntensity:.4}:{})}))}
function mesh(g,c,parent=scene){let m=new THREE.Mesh(g,mat(c));m.castShadow=true;m.receiveShadow=true;parent.add(m);return m}
function box(w,h,d,c,p,x=0,y=0,z=0){let m=mesh(new THREE.BoxGeometry(w,h,d),c,p);m.position.set(x,y,z);return m}
function cyl(rt,rb,h,c,p,x=0,y=0,z=0,n=8){let m=mesh(new THREE.CylinderGeometry(rt,rb,h,n),c,p);m.position.set(x,y,z);return m}
const R=18*Math.SQRT2, UP=new THREE.Vector3(0,1,0);
const height=()=>0;
function normalAt(x,z){let r=Math.hypot(x,z),a=r/18;return r<1e-8?UP.clone():new THREE.Vector3(Math.sin(a)*x/r,Math.cos(a),Math.sin(a)*z/r)}
function distance(a,b){return Math.acos(THREE.MathUtils.clamp(a.dot(b),-1,1))*R}
// ---------------------------------------------------------------------------
// PLANET NAMES - the single source of truth for every player-facing world name.
//
// `id` is the PERSISTED key: planetary storage saves under it and existing saves
// already contain these strings, so an id must never change even when the planet
// is renamed. `system` and `planet` drive every label the player ever sees.
//
// Kestrel planets display bare; Vesper planets carry their system prefix, which
// is also what systemRegions() matches on to gate the motor upgrades. The Cinder
// and Veylorn worlds are roadmap only - they have no regions in the game yet.
// ---------------------------------------------------------------------------
const PLANETS=[
 {id:'rust-flats',    system:'Kestrel', planet:'Ferrix'},
 {id:'ash-dunes',     system:'Kestrel', planet:'Avarra'},
 {id:'crystal-basin', system:'Kestrel', planet:'Prismara'},
 {id:'veyra',         system:'Vesper',  planet:'Veyra',    prefix:true},
 {id:'nyxara',        system:'Vesper',  planet:'Nyxara',   prefix:true},
 {id:'vantaris',      system:'Vesper',  planet:'Vantaris', prefix:true},
 {id:'pyrrha',        system:'Cinder',  planet:'Pyrrha',   prefix:true},
 {id:'theraxis',      system:'Cinder',  planet:'Theraxis', prefix:true},
 {id:'ignara',        system:'Cinder',  planet:'Ignara',   prefix:true},
 {id:'nivara',        system:'Veylorn', planet:'Nivara',   prefix:true},
 {id:'iskara',        system:'Veylorn', planet:'Iskara',   prefix:true},
 {id:'cryalis',       system:'Veylorn', planet:'Cryalis',  prefix:true}
];
const planetDisplay=p=>p.prefix?p.system+' · '+p.planet:p.planet;
// Only the worlds that actually exist as regions.
const LIVE_PLANETS=PLANETS.filter(p=>!p.future);
const SYSTEM_ORDER=['Kestrel','Vesper','Cinder','Veylorn'];

const regions=[
{n:normalAt(-4,7),color:'#718e83',required:0,minerals:[0,1,2],landing:normalAt(-4,7),spawn:normalAt(-3,11)},
{n:normalAt(38,0),color:'#b3a084',required:1,minerals:[2,3,4],landing:normalAt(38,0)},
{n:normalAt(-19,43),color:'#707ea0',required:3,minerals:[3,5,6],landing:normalAt(-19,43)},
{n:normalAt(-4,7),color:'#252936',required:7,requiredDrill:8,minerals:[7,5],landing:normalAt(-4,7),dark:true},
{n:normalAt(38,0),color:'#252936',required:7,requiredDrill:8,minerals:[8,7],landing:normalAt(38,0),dark:true},
{n:normalAt(-19,43),color:'#252936',required:7,requiredDrill:9,minerals:[9,8,7],landing:normalAt(-19,43),dark:true},
// CINDER - three volcanic worlds, unlocked in order. Each is its own sphere
// with its own terrain, scenery, deposits and storage.
{n:normalAt(-4,7),color:'#9c4a2f',required:7,requiredDrill:10,minerals:[10,8,5],landing:normalAt(-4,7),cinder:0},
{n:normalAt(-4,7),color:'#2f6a6e',required:7,requiredDrill:10,requiredVisit:6,minerals:[10,11,8],landing:normalAt(-4,7),cinder:1},
{n:normalAt(-4,7),color:'#6d2340',required:7,requiredDrill:11,requiredVisit:7,minerals:[12,10,8],landing:normalAt(-4,7),cinder:2},
// VEYLORN - three frozen worlds, unlocked in order after Cinder. Broad, open
// and windswept; their deposits freeze over and need heat before they give.
{n:normalAt(-4,7),color:'#9fc4e2',required:7,requiredDrill:12,requiredVisit:8,minerals:[13,7,9],landing:normalAt(-4,7),cinder:3,frozen:0},
{n:normalAt(-4,7),color:'#6ea7c6',required:7,requiredDrill:12,requiredVisit:9,minerals:[14,13,9],landing:normalAt(-4,7),cinder:4,frozen:1},
{n:normalAt(-4,7),color:'#7c8fd6',required:7,requiredDrill:13,requiredVisit:10,minerals:[15,14,13],landing:normalAt(-4,7),cinder:5,frozen:2},
// ORBITAL BASE - not a planet. A station in open space, appended after the
// twelve so every planet keeps its index. No terrain, minerals or storage id.
{n:normalAt(0,0),color:'#1b2533',required:1,minerals:[],landing:normalAt(0,0),station:true}
];
const ORBITAL=12;
const isStation=b=>!!regions[b]?.station;
// One source of truth: every region label comes from the PLANETS table above.
LIVE_PLANETS.forEach((p,i)=>{if(regions[i])regions[i].name=planetDisplay(p)});regions[ORBITAL].name='Orbital Base';
const sameSurface=(a,b)=>a===b;
// Which planetary system a body belongs to, straight from the PLANETS table.
const planetOf=body=>Math.max(0,SYSTEM_ORDER.indexOf(PLANETS[body]?.system));
function vesperRegion(n){let best=3;for(let i=4;i<6;i++)if(regions[i].n.dot(n)>regions[best].n.dot(n))best=i;return best}
function regionOpen(i){const r=regions[i];return moduleCount>=r.required&&drill>=(r.requiredDrill||1)
 &&(r.requiredVisit===undefined||visited.has(regions[r.requiredVisit].name))}
function regionIndex(n){let best=0;for(let i=1;i<3;i++)if(regions[i].n.dot(n)>regions[best].n.dot(n))best=i;return best}
function offsetNormal(n,x,z){let tangent=new THREE.Vector3(1,0,0).projectOnPlane(n).normalize(),across=new THREE.Vector3().crossVectors(n,tangent);return stepNormal(n,tangent.multiplyScalar(x).addScaledVector(across,z),Math.hypot(x,z))}
for(let r of regions)r.spawn=offsetNormal(r.landing,0,3.8);
for(let [i,center] of [[0,[0,0,0]],[1,[180,40,-85]],[2,[-155,65,-160]],[3,[100,-110,190]],[4,[210,-150,120]],[5,[5,-190,265]],[6,[-230,120,70]],[7,[-60,215,-250]],[8,[265,95,230]],[9,[-300,-70,-180]],[10,[130,245,175]],[11,[-130,-250,-60]],[12,[60,120,-30]]]){let root=new THREE.Group(),details=new THREE.Group();root.position.set(...center);root.add(details);scene.add(root);worlds.push({root,details,center:root.position})}
function worldPoint(n,body=activeRegion,offset=0){return ground(n,offset).add(worlds[body].center)}
function workerHome(body){return body===0?homeNormal:regions[body].spawn}

let activeRegion=0,boundaryToast=0;
function localBase(){return regions[activeRegion].landing}
function nearBase(){return !flight&&distance(player.n,localBase())<4.7}
function travelTo(i){if(!nearBase()||!regions[i]||moduleCount<regions[i].required||drill<(regions[i].requiredDrill||1)||i===activeRegion)return;bankCargo(activeRegion);/* credit the DEPARTURE planet */let from=activeRegion,a=worldPoint(offsetNormal(regions[from].landing,-2.8,0),from,1),b=worldPoint(offsetNormal(regions[i].landing,-2.8,0),i,1),liftA=a.clone().addScaledVector(regions[from].landing,30),liftB=b.clone().addScaledVector(regions[i].landing,30),middle=liftA.clone().lerp(liftB,.5).add(new THREE.Vector3(0,50,0));flight={from,to:i,start:Date.now(),curve:new THREE.CatmullRomCurve3([a,liftA,middle,liftB,b])};watchConstruction=false;if(hudPanel==='travel')hudPanel='';   // the menu has done its job once you lift off
 vel.set(0,0);keys={};stick.set(0,0);mining=false;investigating=false;target=null;nearDiscovery=null;basePanel=false;player.g.visible=false;saveGame();updateUI()}
function finishFlight(){let destination=flight.to;flight=null;activeRegion=destination;worlds[destination].details.add(player.g);initRobot(player,regions[destination].spawn);player.g.visible=true;back.copy(player.forward);vel.set(0,0);keys={};stick.set(0,0);visited.add(regions[destination].name);telemetry.event('reached',regions[destination].name,true);toast('Landed · '+regions[destination].name+' · local storage online');saveGame();updateUI()}


const craters=[[-18,-25,7,3.2],[26,30,8,3.8],[-35,5,6.5,2.8],[-12,13,5,2.8]].map(([x,z,r,depth])=>({n:normalAt(x,z),r,depth}));
const canyons=[[3,-24],[-28,30],[-13,20]].map(([x,z])=>{let n=normalAt(x,z),along=new THREE.Vector3(1,0,0).projectOnPlane(n).normalize(),across=new THREE.Vector3().crossVectors(along,n).normalize();if(x===-13){across=normalAt(-13,24).projectOnPlane(n).normalize();along.crossVectors(n,across).normalize()}return {n,along,across,halfLength:x===-13?7:13}});
function canyonCoords(n,c){return {u:n.dot(c.along)*R,v:n.dot(c.across)*R,near:n.dot(c.n)>.7}}
// Canyons are carved into the shared sphere that bodies 0-5 render. Cinder
// worlds have their own geometry and no canyons, so the cut must not follow
// them across - that would be an invisible wall with nothing drawn there.
function terrainWalkable(n,body=activeRegion){if(isStation(body))return stationWalkable(n);if(body===IGNARA_BODY)return ignaraDry(n);
 if(body>=CINDER_FIRST)return true;
 return !canyons.some(c=>{let p=canyonCoords(n,c);return p.near&&Math.abs(p.u)<c.halfLength&&Math.abs(p.v)<2.7})}
function baseSurface(n){let h=.23*Math.sin(n.x*10+n.z*4)*Math.cos(n.y*9)+.16*Math.cos(n.z*14-n.y*3);h+=1.5*Math.exp((n.dot(regions[2].n)-1)*23)+1.7*Math.exp((n.dot(regions[1].n)-1)*29);for(let c of craters){let d=distance(n,c.n);h-=c.depth*Math.exp(-Math.pow(d/(c.r*.7),2));h+=.8*Math.exp(-Math.pow((d-c.r)/1.6,2));}return R+h}
function surface(n,walking=true){let h=baseSurface(n);for(let c of canyons){let p=canyonCoords(n,c);if(!p.near)continue;let edge=THREE.MathUtils.smoothstep(Math.abs(p.u),c.halfLength-1,c.halfLength+1),side=THREE.MathUtils.smoothstep(Math.abs(p.v),1.7,3.5);h-=4.2*(1-edge)*(1-side)}
return h}

// ---------------------------------------------------------------------------
// CINDER - terrain shape for the three volcanic worlds (bodies 6, 7, 8).
//
// Kestrel and Vesper share one sculpted sphere that is cloned and recoloured per
// body. Cinder does not: each planet gets its own relief, built here and baked
// into its own geometry below. Everything in this block runs off cRand(), a
// private stream, so the shared world RNG - and therefore every existing rock,
// field and landmark on bodies 0-5 - is untouched no matter when this runs.
//
// The three reliefs are deliberately different in KIND, not just in colour:
// Pyrrha rolls, Theraxis steps, Ignara cuts.
// ---------------------------------------------------------------------------
const CINDER_FIRST=6,CINDER_LANDING=normalAt(-4,7);
const VEYLORN_FIRST=9;   // bodies 9,10,11 - Nivara, Iskara, Cryalis
const isFrozenBody=b=>b>=VEYLORN_FIRST&&b<VEYLORN_FIRST+3;   // the station after them is not frozen
const IGNARA_BODY=CINDER_FIRST+2,IGNARA_SEA_REL=.36,IGNARA_SHORE=.55;
// The same height the orange used, so the sea covers exactly what looked molten.
let ignaraSeaCache=null;
function ignaraSeaLevel(){
 if(ignaraSeaCache!==null)return ignaraSeaCache;
 const hs=[],gold=Math.PI*(3-Math.sqrt(5));
 for(let i=0;i<1400;i++){
  const y=1-2*(i+.5)/1400,r=Math.sqrt(Math.max(0,1-y*y)),a=i*gold;
  hs.push(cinderSurface(new THREE.Vector3(r*Math.cos(a),y,r*Math.sin(a)).normalize(),IGNARA_BODY));
 }
 hs.sort((a,b)=>a-b);
 return ignaraSeaCache=Math.min(hs[Math.floor(hs.length*IGNARA_SEA_REL)],R-.8);
}
// Dry enough to stand on, with a margin so nothing is placed in the surf.
function ignaraDry(n,margin=0){return cinderSurface(n,IGNARA_BODY)>=ignaraSeaLevel()+margin}
let cinderSeed=90210;const cRand=()=>(cinderSeed=cinderSeed*16807%2147483647)/2147483647;
const cPick=(a,b)=>a+cRand()*(b-a);
// A normal at least `away` units of arc from the landing site.
function cinderSpot(away=9){
 for(let i=0;i<200;i++){
  const y=1-2*cRand(),a=cRand()*6.283,r=Math.sqrt(Math.max(0,1-y*y));
  const n=new THREE.Vector3(r*Math.cos(a),y,r*Math.sin(a));
  if(distance(n,CINDER_LANDING)>away)return n;
 }
 return offsetNormal(CINDER_LANDING,away+2,0);
}
// Pyrrha rolls gently, Theraxis terraces into layered shelves, Ignara throws up
// ridges and drops troughs between them.
// Flat treads with short risers between them. Quantizing outright - which is
// what a plain Math.round does - puts a cliff at every single step, and the
// whole planet reads as unclimbable even though the steps are small.
function terrace(t,steps){const q=t*steps,f=Math.floor(q);
 return (f+THREE.MathUtils.smoothstep(q-f,.38,.72))/steps;}

// One relief model, three settings. These numbers came out of the terrain
// tuner, where each world was shaped by eye against a Sprocket-height marker,
// so they are a recorded art decision rather than something to re-derive:
// ridge blends rolling hills into ridgelines, sharp turns rounded backs into
// knife edges, trough cuts the valleys between them, terr steps the slopes.
const CINDER_SHAPE=[
 // amp  ridge sharp trough freq  terr steps cones coneH fiss fissD
 {amp:2.00,ridge:.31,sharp:2.4,trough:.70,freq:3.4,terr:.42,steps:3.8,cones:11,coneH:3.9,fiss:11,fissD:2.7}, // Pyrrha
 {amp:1.45,ridge:.32,sharp:4.2,trough:.65,freq:6.4,terr:1.00,steps:2.1,cones: 5,coneH:2.6,fiss:11,fissD:4.8}, // Theraxis
 {amp:.60,ridge:.30,sharp:6.0,trough:.50,freq:5.0,terr:0,steps:4.3,cones:30,coneH:8.0,fiss: 5,fissD:0.9,basins:18,basinD:3.4,oct:1,warp:.5},  // Ignara
 // VEYLORN - broad, open and flat by design: 80-90% walkable, with the
 // interest in the surface rather than in anything that blocks the way.
 {amp:.30,ridge:.22,sharp:4,trough:.35,freq:3.6,terr:0,steps:4,cones:16,coneR:11,coneH:2.4,fiss:5,fissD:.9,basins:12,basinR:15,basinD:1.5,oct:1,warp:.45,crater:{r:13,depth:1.6,rim:.7}},   // Nivara
 {amp:.34,ridge:.34,sharp:5,trough:.40,freq:4.2,terr:0,steps:4,cones:14,coneR:12,coneH:2.2,fiss:7,fissD:1.1,basins:14,basinR:16,basinD:1.6,oct:2,jag:.25,warp:.50,crater:{r:12,depth:1.8,rim:.8}},  // Iskara
 {amp:.38,ridge:.40,sharp:5,trough:.40,freq:4.0,terr:0,steps:4,cones:18,coneR:10,coneH:3.0,fiss:6,fissD:1.0,basins:12,basinR:15,basinD:1.7,oct:2,jag:.30,warp:.55,crater:{r:14,depth:2.0,rim:.9}}   // Cryalis
];
const RIDGE_AXES=[[1.45,0,1],[.52,1.31,-.78],[-1.1,.6,1.4],[.8,-1.5,.3],[1.9,.9,-1.2],[-.7,1.2,1.1]];
function ipow(x,e){let r=1;while(e>0){if(e&1)r*=x;x*=x;e>>=1}return r}
function ridgedFractal(px,py,pz,freq,sharp,octaves,gain){
 const whole=Math.round(sharp),exact=Math.abs(sharp-whole)<1e-9;
 const r=(d,f)=>{const v=1-Math.abs(Math.sin((px*d[0]+py*d[1]+pz*d[2])*f));
  return exact?ipow(v,whole):Math.pow(v,sharp)};
 // The broad shape is four ridge systems crossing, so the land reads as a
 // network of crests meeting in peaks, not a few long parallel ribbons.
 let h=Math.max(r(RIDGE_AXES[0],freq),r(RIDGE_AXES[1],freq),
  r(RIDGE_AXES[2],freq*.86),r(RIDGE_AXES[3],freq*1.13));
 // Finer crests are ADDED on top. Averaging octaves together smooths a surface
 // out - the opposite of what a jagged skyline needs - so each one piles its
 // own shorter, sharper crests onto the shape below it. The constant is about
 // the mean of the ridge term, subtracted so the world does not simply rise.
 // How FEW octaves there are is what keeps the ground walkable: every octave
 // halves the wavelength, and once a crest is only a unit or two across it
 // stops being scenery and becomes something Sprocket has to climb over.
 let a=gain,f=freq*2.05;
 for(let o=2;o<=octaves;o++){
  h+=a*(r(RIDGE_AXES[o%RIDGE_AXES.length],f)-.09);
  a*=.55;f*=2.05;
 }
 return h;
}
function cinderRelief(n,k){
 const p=CINDER_SHAPE[k],f=p.freq;
 let nx=n.x,ny=n.y,nz=n.z;
 if(p.warp){
  // Domain warp, applied ONCE here and then used by every term below. Each of
  // roll, ridge and trough is a function of a single straight combination of
  // the coordinates, so on its own each one bands the sphere in regular arcs -
  // the trough term most of all, since it carries the most weight. Warping the
  // sampling direction first makes all three wander together, which is what
  // takes the drawn-on, circular look out of the whole surface rather than
  // just out of the ridges.
  const wf=f*.6;
  nx+=p.warp*Math.sin(n.y*wf*1.7+n.z*wf*.9);
  ny+=p.warp*Math.sin(n.z*wf*1.3-n.x*wf*1.1);
  nz+=p.warp*Math.sin(n.x*wf*1.5+n.y*wf*.7);
  const len=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;nx/=len;ny/=len;nz/=len;
 }
 const roll=Math.sin(nx*f*1.20+nz*f*.63)*Math.cos(ny*f*1.06);
 const ridged=p.oct?ridgedFractal(nx,ny,nz,f*1.45,p.sharp,p.oct,p.jag||0)
  :Math.pow(1-Math.abs(Math.sin(nx*f*1.45+nz*f)),p.sharp);
 const trough=Math.pow(Math.cos(ny*f*1.24-nx*f*.73),2);
 let h=roll*(1-p.ridge)+ridged*p.ridge*1.8-trough*p.trough;
 if(p.terr>0)h=h*(1-p.terr)+terrace(h,p.steps)*p.terr;
 return h;   // amp is applied by the caller, alongside cones and fissures
}
// Pyrrha's lava pools and vents are laid out HERE, before any geometry exists,
// so cinderSurface can sink a real basin under each one. A pool dropped on top
// of finished ground is just a disc; a pool with the ground dished out beneath
// it is molten rock sitting in a hollow, which is what it has to read as.
const PYRRHA=6;
function pyrrhaSites(count,rMin,rMax,depthMin,depthMax,taken,gap){
 const out=[];
 const cands=[];
 for(let t=0;t<1600&&cands.length<600;t++){
  const c=cinderSpot(12);
  if(taken.every(o=>distance(c,o.n)>gap+o.r))cands.push(c);
 }
 for(const n of farthestFirst(cands,count))
  out.push({n,r:cPick(rMin,rMax),depth:cPick(depthMin,depthMax),
   seed:cRand(),phase:cRand()});
 return out;
}
const CINDER_TERRAIN=[0,1,2,3,4,5].map(k=>{
 const shape=CINDER_SHAPE[k],amp=shape.amp;
 // A private stream per world: feature counts can change freely without moving
 // the lava pools and springs that cRand places further down.
 let fs=90210+k*7919;const fRand=()=>(fs=fs*16807%2147483647)/2147483647;
 const fSpot=away=>{
  for(let t=0;t<160;t++){
   const y=1-2*fRand(),a=fRand()*6.283,r=Math.sqrt(Math.max(0,1-y*y));
   const n=new THREE.Vector3(r*Math.cos(a),y,r*Math.sin(a));
   if(distance(n,CINDER_LANDING)>away)return n;
  }
  return offsetNormal(CINDER_LANDING,away+2,0);
 };
 const cones=[],fissures=[];
 const cr=shape.coneR??3.4,cSpread=shape.coneR?shape.coneR*.94:3.2;
 for(let i=0;i<shape.cones;i++)
  cones.push({n:fSpot(10),r:cr+fRand()*cSpread,h:shape.coneH*.6+fRand()*shape.coneH*.5});
 for(let i=0;i<shape.fiss;i++)
  fissures.push({n:fSpot(11),r:2.2+fRand()*2.2,depth:shape.fissD*.6+fRand()*shape.fissD*.5});
 const basins=[];
 const bR=shape.basinR??7,bSpread=shape.basinR?shape.basinR*.85:6;
 for(let i=0;i<(shape.basins||0);i++)
  basins.push({n:fSpot(14),r:bR+fRand()*bSpread,depth:shape.basinD*.7+fRand()*shape.basinD*.6});
 // PYRRHA: two memorable wide pools, four smaller ones, vents between them.
 // THERAXIS: five cooling pools and three geothermal springs, deliberately set
 // apart so the walk between water and lava is the loop.
 // Theraxis works its lava; Pyrrha and Ignara just have it.
 const volcanic=k<3;
 const bigPools=k===0?pyrrhaSites(2,3.4,4.5,1.5,1.9,[],6):[];
 const pools=!volcanic?[]
            :k===0?[...bigPools,...pyrrhaSites(3,1.8,2.8,1.0,1.4,bigPools,5)]
            :k===1? pyrrhaSites(8,2.2,3.2,1.1,1.5,[],5.5)
            :       pyrrhaSites(5,2.4,3.5,1.2,1.7,[],5.5);
 const vents=k===0?pyrrhaSites(5,1.1,1.6,.55,.85,pools,5):[];
 const craters=shape.crater?[{n:fSpot(16),...shape.crater}]:[];
 // Obsidian is only ever quenched out of lava, so every volcanic world needs
 // water of its own. Theraxis keeps the most - it is the geothermal world -
 // and the other two carry enough to run the loop without a ferry run.
 // Springs sit 9+ units clear of every pool: far enough to be a trip, close
 // enough that a round trip is not a trek across empty ground.
 const water=k===1?pyrrhaSites(3,2.0,2.8,.85,1.15,pools,9):[];
 return {amp,cones,fissures,basins,craters,pools,vents,water};
});
// Distance from n to the shorter great-circle arc between a and b. Off the ends
// of the arc the nearest point is an endpoint, so a causeway stops at its shore
// instead of carrying on round the planet.
function arcDistance(n,a,b){
 const g=new THREE.Vector3().crossVectors(a,b),len=g.length();
 if(len<1e-9)return distance(n,a);
 g.divideScalar(len);
 const q=n.clone().addScaledVector(g,-n.dot(g));
 if(q.lengthSq()<1e-12)return distance(n,a);
 q.normalize();
 const ab=a.dot(b);
 if(q.dot(a)>=ab&&q.dot(b)>=ab)return distance(n,q);
 return Math.min(distance(n,a),distance(n,b));
}
function cinderSurface(n,body){
 const k=body-CINDER_FIRST,p=CINDER_TERRAIN[k];
 if(!p)return R;
 let h=cinderRelief(n,k)*p.amp;
 for(const c of p.cones){const d=distance(n,c.n);if(d<c.r*2.6){const u=d/c.r;
  h+=c.h*Math.exp(-u*u)-c.h*.48*Math.exp(-u*u*9.6);}}
 for(const f of p.fissures){const d=distance(n,f.n);if(d<f.r*2.4){const u=d/f.r;h-=f.depth*Math.exp(-u*u);}}
 for(const b of p.basins||[]){const d=distance(n,b.n);if(d>b.r*2.1)continue;
  const u=d/b.r;h-=b.depth*Math.exp(-u*u);}
 // One wide, shallow crater per frozen world: a dish with a low rim, gentle
 // enough to walk straight across and big enough to recognise from the rim.
 for(const c of p.craters||[]){const d=distance(n,c.n);if(d>c.r*2.2)continue;
  const u=d/c.r;
  h-=c.depth*Math.exp(-u*u*1.3);
  h+=c.rim*Math.exp(-Math.pow((d-c.r*1.05)/(c.r*.3),2));}
 // Lava basins: a flat-bottomed hollow ringed by a low lip of cooled rock.
 for(const b of p.pools||[]){const d=distance(n,b.n);if(d>b.r*2.2)continue;
  const inner=THREE.MathUtils.smoothstep(d,b.r*.72,b.r*1.06);
  h-=b.depth*(1-inner);
  h+=b.depth*.78*Math.exp(-Math.pow((d-b.r*1.12)/(b.r*.32),2));
 }
 // Spring basins: the same hollow-with-a-lip treatment as the lava.
 for(const w of p.water||[]){const d=distance(n,w.n);if(d>w.r*2.2)continue;
  const inner=THREE.MathUtils.smoothstep(d,w.r*.74,w.r*1.06);
  h-=w.depth*(1-inner);
  h+=w.depth*.7*Math.exp(-Math.pow((d-w.r*1.14)/(w.r*.32),2));
 }
 // Vent craters: narrower, steeper, with a taller rim.
 for(const v of p.vents||[]){const d=distance(n,v.n);if(d>v.r*2.6)continue;
  h-=v.depth*Math.exp(-Math.pow(d/(v.r*.78),2));
  h+=v.depth*.95*Math.exp(-Math.pow((d-v.r*1.25)/(v.r*.46),2));
 }
 for(const br of p.bridges||[]){const d=arcDistance(n,br.a,br.b);if(d>br.w*2.3)continue;
  const u=d/br.w;h+=br.rise*Math.exp(-u*u);
 }
 // A calm apron around the landing site: every arrival is on flat, walkable ground.
 return R+h*THREE.MathUtils.smoothstep(distance(n,CINDER_LANDING),3.4,10);
}
// Bodies 0-5 share one sculpted sphere, exactly as before. Cinder bodies carry
// their own relief, so height has to know which world it is being asked about.
function surfaceFor(n,body){return body>=CINDER_FIRST?cinderSurface(n,body):surface(n)}
function ground(n,offset=0,body=activeRegion){return n.clone().multiplyScalar(surfaceFor(n,body)+offset)}
function regionAt(n){let best=regions[0];for(let r of regions.slice(0,3))if(r.n.dot(n)>best.n.dot(n))best=r;return best}
const terrain=new THREE.IcosahedronGeometry(1,36),pos=terrain.attributes.position,cols=[];
for(let i=0;i<pos.count;i+=3){let center=new THREE.Vector3();for(let j=0;j<3;j++){let n=new THREE.Vector3().fromBufferAttribute(pos,i+j).normalize();center.add(n);let v=n.clone().multiplyScalar(surface(n,false));pos.setXYZ(i+j,v.x,v.y,v.z)}center.normalize();let c=new THREE.Color('#ffffff').multiplyScalar(.85+rand()*.15);if(canyons.some(c=>{let p=canyonCoords(center,c);return p.near&&Math.abs(p.u)<c.halfLength+1&&Math.abs(p.v)<3.5}))c.multiplyScalar(.58);if(Math.sin(center.y*43+center.x*6)>.9)c.lerp(new THREE.Color('#c5c9bd'),.25);for(let j=0;j<3;j++)cols.push(c.r,c.g,c.b)}
terrain.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));terrain.computeVertexNormals();
let land=new THREE.Mesh(terrain,new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:1}));
land.receiveShadow=true;land.material.color.set(regions[0].color);worlds[0].root.add(land);
for(let i=1;i<6;i++){let other=land.clone();other.material=land.material.clone();other.material.color.set(regions[i].color);worlds[i].root.add(other)}
const staticStart=new Set(scene.children);
const blockers=[],bigrocks=[],obstacles=[],scatter=[];function rock(x,z,s=1,c='#a6aea2',block=true){let m=mesh(new THREE.DodecahedronGeometry(1,0),c);m.position.set(x,height(x,z)+s*.35,z);m.scale.set(s,s*(.7+rand()*.6),s*.75);m.rotation.set(rand(),rand()*6,rand()*.3);if(block){blockers.push({x,z,r:s*.72});bigrocks.push(m)}else scatter.push({x,z,s,r:s*.72,h:s*.35+m.scale.y,m});return m}
// Deliberate ridges, split canyon, and a standing-stone crown.
for(let i=0;i<10;i++)rock(-17+i*1.5,-14-Math.sin(i*.5)*2,1.6+rand()*1.3);
for(let side of [-1,1])for(let i=0;i<6;i++)rock(7+side*2.5+i*.27,-2-i*1.55,1.5+rand()*.7,'#8e9c99');
for(let i=0;i<5;i++){let a=i/5*Math.PI*2;let m=rock(14+Math.cos(a)*3,-12+Math.sin(a)*3,1.1,'#c0c6b5');m.scale.y=4.5+i*.3}
for(let i=0;i<95;i++){let a=rand()*6.283,r=8+rand()*17,x=Math.cos(a)*r,z=Math.sin(a)*r;if(Math.abs(x-7)<4&&z<1&&z>-12)continue;rock(x,z,.25+rand()*.6,rand()>.5?'#afbaab':'#607973',false)}
// Teal fan growth; small enough to never hide a path.
for(let i=0;i<200;i++){let x=(rand()-.5)*49,z=(rand()-.5)*49;if(x*x+z*z>640||x*x+z*z<25)continue;let g=new THREE.Group();g.position.set(x,height(x,z),z);scene.add(g);for(let k=0;k<3;k++){let f=mesh(new THREE.ConeGeometry(.18,.5+rand()*.6,4),'#367b79',g);f.position.set((k-1)*.17,.25,0);f.rotation.z=(k-1)*.45;}}
const base={x:-4,z:7};let ship=new THREE.Group();ship.position.set(base.x,height(base.x,base.z),base.z);scene.add(ship);cyl(2.4,2.7,.18,'#536971',ship,0,.08,0,32);cyl(1.1,1.45,1.7,'#dee1cb',ship,0,1.3,0);cyl(.65,1.1,.8,'#e9e8d2',ship,0,2.5,0);cyl(.25,.65,.6,'#f0eedb',ship,0,3.2,0);box(1.1,.5,.15,'#253f4b',ship,0,2.25,1);box(.7,.17,.18,'#a9ead9',ship,0,2.3,1.1);for(let a of [0,2.094,4.189]){let leg=new THREE.Group();leg.rotation.y=a;ship.add(leg);box(.4,1.4,.5,'#8d9a94',leg,0,.8,1.35).rotation.x=-.4;box(.7,.2,1,'#d7d8bc',leg,0,.2,1.85)}let mast=cyl(.035,.035,2,'#d3d9c4',ship,.4,3.8,0);let beacon=mesh(new THREE.SphereGeometry(.13,8,8),'#d6f58d',ship);beacon.material=mat('#d6f58d',true);beacon.position.set(.4,4.9,0);blockers.push({x:base.x,z:base.z,r:1.7,region:0});
function robot(color){let g=new THREE.Group();scene.add(g);let body=box(.85,.55,1.05,color,g,0,.65,0);box(.69,.26,.34,'#253c48',g,0,.92,.32);box(.48,.09,.05,'#b3f5e4',g,0,.95,.51);let wheels=[];for(let x of [-.48,.48])for(let z of [-.35,.35]){let w=cyl(.23,.23,.2,'#273d47',g,x,.25,z,10);w.rotation.z=Math.PI/2;wheels.push(w)}let cargo=box(.64,.3,.5,'#425b62',g,0,.94,-.25);let arm=box(.17,.17,.65,'#d2d8c1',g,.52,.58,.52);let bit=cyl(.1,.19,.3,'#9bc7c1',g,.52,.58,.94);bit.rotation.x=Math.PI/2;return{g,body,wheels,cargo,arm,bit}}
// --- Sprocket -----------------------------------------------------------------
// The walking explorer figure. He started life in Scrapfall, went out to the
// starfall-v5 prototype, and is back here as the player. He returns the same
// six parts the rover does - g, body, wheels, cargo, arm, bit - so everything
// that already animates the player keeps working: wheels is empty because he
// walks, and body sits at y=.65 so the existing bob lands in the right place.
let sprocketPatchTexture=null;
function sprocketRound(w,h,d,r,color,parent,x=0,y=0,z=0){let geo=new THREE.BoxGeometry(w,h,d,3,3,3),p=geo.attributes.position;for(let i=0;i<p.count;i++){let v=new THREE.Vector3().fromBufferAttribute(p,i),inner=new THREE.Vector3(THREE.MathUtils.clamp(v.x,-w/2+r,w/2-r),THREE.MathUtils.clamp(v.y,-h/2+r,h/2-r),THREE.MathUtils.clamp(v.z,-d/2+r,d/2-r));v.sub(inner).normalize().multiplyScalar(r).add(inner);p.setXYZ(i,v.x,v.y,v.z)}geo.computeVertexNormals();let m=mesh(geo,color,parent);m.position.set(x,y,z);return m;}
function sprocketRobot(){
 let g=new THREE.Group();g.userData.sprocketModel='short-explorer';scene.add(g);let body=new THREE.Group();body.position.y=.65;g.add(body);const cream='#e4e6cb',orange='#cd7439',joint='#34424b';
 body.material=sprocketRound(.9,.58,.66,.16,cream,body,0,.12,0).material;sprocketRound(.49,.21,.07,.035,orange,body,0,.19,.335);box(.3,.08,.03,joint,body,0,-.04,.346);
 let head=new THREE.Group();head.position.y=.66;body.add(head);sprocketRound(1.03,.6,.72,.16,cream,head);sprocketRound(.84,.36,.08,.08,'#152832',head,0,.015,.36);
 for(let x of [-.22,.22]){let eye=sprocketRound(.16,.115,.04,.035,'#66d9ff',head,x,.025,.409);eye.material=mat('#66d9ff',true)}sprocketRound(.16,.25,.4,.06,orange,head,-.5,-.015,-.04);
 cyl(.025,.03,.2,joint,head,-.29,.39,-.1);let lamp=mesh(new THREE.SphereGeometry(.065,8,6),'#a9e4ff',head);lamp.position.set(-.29,.51,-.1);lamp.material=mat('#a9e4ff',true);
 let legs=[];for(let side of [-1,1]){let leg=new THREE.Group();leg.position.set(side*.26,.43,0);g.add(leg);cyl(.12,.12,.26,joint,leg,0,-.11,0);sprocketRound(.28,.23,.29,.055,cream,leg,0,-.1,.015);sprocketRound(.43,.2,.57,.065,joint,leg,0,-.31,.11);sprocketRound(.36,.085,.25,.025,orange,leg,0,-.245,.22);legs.push(leg)}
 let arms=[];for(let side of [-1,1]){let a=new THREE.Group();a.position.set(side*.53,.23,0);body.add(a);let shoulder=mesh(new THREE.SphereGeometry(.14,8,6),joint,a);sprocketRound(.25,.3,.29,.065,cream,a,side*.025,-.12,.035);sprocketRound(.22,.18,.25,.04,orange,a,side*.025,-.32,.06);for(let sign of [-1,1])box(.045,.12,.13,joint,a,side*.025+sign*.08,-.43,.10);arms.push(a)}
 let arm=arms[1];let tool=new THREE.Group();tool.position.set(.025,-.31,.23);arm.add(tool);cyl(.105,.13,.18,joint,tool,0,0,0).rotation.x=Math.PI/2;let bit=cyl(.08,.15,.24,'#9bc7c1',tool,0,0,.17);bit.rotation.x=Math.PI/2;
 // The removable-in-future pack is its own attachment; cargo remains the fill indicator.
 let backpack=new THREE.Group();backpack.name='Sprocket backpack';backpack.position.set(0,.15,-.47);body.add(backpack);sprocketRound(.65,.64,.35,.08,'#697d76',backpack);for(let x of [-.24,.24])box(.065,.58,.025,joint,backpack,x,0,-.185);sprocketRound(.46,.2,.18,.05,orange,backpack,0,-.12,-.24);let cargo=sprocketRound(.48,.16,.29,.055,'#a5aa8b',backpack,0,.37,0);sprocketRound(.17,.13,.02,.012,'#c6b88f',backpack,.18,.12,-.184);box(.12,.02,.025,joint,backpack,.18,.12,-.2).rotation.z=.45;
 backpack.userData.label='I BRAKE FOR NO ONE';if(!sprocketPatchTexture&&document.createElement){let canvas=document.createElement('canvas');canvas.width=256;canvas.height=128;let ctx=canvas.getContext('2d');if(ctx){ctx.fillStyle='#d3c79e';ctx.fillRect(0,0,256,128);ctx.strokeStyle='#a77746';ctx.lineWidth=9;ctx.strokeRect(5,5,246,118);ctx.fillStyle='#26353b';ctx.font='bold 29px sans-serif';ctx.textAlign='center';ctx.fillText('I BRAKE',128,51);ctx.fillText('FOR NO ONE',128,91);sprocketPatchTexture=new THREE.CanvasTexture(canvas);sprocketPatchTexture.colorSpace=THREE.SRGBColorSpace;}}if(sprocketPatchTexture){let patch=new THREE.Mesh(new THREE.PlaneGeometry(.48,.24),lightMaterial(lightMaterial(new THREE.MeshStandardMaterial({map:sprocketPatchTexture,roughness:1}))));patch.rotation.y=Math.PI;patch.position.set(0,.09,-.192);backpack.add(patch)}
 box(.15,.035,.02,'#92998a',body,-.24,.32,.325).rotation.z=-.25;box(.10,.025,.02,'#92998a',head,.28,-.24,.31).rotation.z=.3;
 return {g,body,head,legs,arms,wheels:[],cargo,backpack,arm,bit,sprocket:true,gait:0};
}
function animateSprocket(r,dt,walking=false,working=false){if(!r.sprocket)return;r.gait+=dt*(walking?14:2);let stride=walking?.23:0;for(let i=0;i<r.legs.length;i++){r.legs[i].rotation.x=Math.sin(r.gait+i*Math.PI)*stride;r.legs[i].position.y=.43+(walking?Math.max(0,Math.sin(r.gait+i*Math.PI))*.025:0)}r.head.rotation.y=working?0:Math.sin(r.gait*.35)*.025;r.arms[0].rotation.x=working?-.5:walking?-Math.sin(r.gait)*.15:0;if(!working)r.arm.rotation.x=walking?Math.sin(r.gait)*.15:0;else {r.workTime=(r.workTime||0)+dt;r.arm.rotation.x=-.65+Math.sin(r.workTime*20)*.22;}}
// The player is Sprocket; worker bots stay rovers.
let player=sprocketRobot();player.g.position.set(-3,height(-3,11),11);
const sprocketBox=new THREE.Box3().setFromObject(player.g),SPROCKET_HEIGHT=sprocketBox.max.y-sprocketBox.min.y;
const names=['Aluminum','Copper','Silicon','Titanium','Circuitry','Crystal','Plasma','Iridium','Basalt','Halide','Sulphur','Obsidian','Ember','Voidglass','Rime','Starmetal','Aetherite'],colors=['#d8dbb4','#eaa36f','#66707a','#b8c9de','#a8cf79','#baa1f1','#ed8cb1','#6fd0ff','#8b8f98','#b8f26a','#e4cf60','#494452','#ed8557','#ff6fc8','#b8dde4','#d9a86a','#d8c2ff'];
const drillMarks=[1,2,3,4,5,6,7,8,8,9,10,10,11,12,12,13,8],drillLabel=mark=>names.filter((_,i)=>drillMarks[i]===mark).join(' + ');const REGION_RENAMES={'Vesper · The Shallows':'Vesper · Veyra','Vesper · Grey Reach':'Vesper · Nyxara','Vesper · Saltpan':'Vesper · Vantaris','Rust Flats':'Ferrix','Ash Dunes':'Avarra','Crystal Basin':'Prismara'};
// Aetherite is a rare fourth mineral found only on Nyxara. Small seams, slow to
// come back, and no helper will touch it - Sprocket mines every grain by hand.
const PLASMA=6;   // what the Fuel Refinery renders into fuel
const AETHERITE=names.length-1,AETHER_TOTAL=12,AETHER_REGROW=14400,AETHER_SHARD='#7ff2e6';
const deposits=[];
// ---- Ore formations ----------------------------------------------------
// Seven crystal habits, one per mineral, chosen so no two minerals sharing a
// planet share a silhouette. Shapes are drawn from a per-deposit stream keyed
// on position; the world stream is then advanced by exactly what the old
// geometry consumed (measured: 35 for aluminum, 49 for aetherite, 21 for the
// rest) so every rock, pad and field placed afterwards lands where it did.
const GOLD=2.399963229728653;
const LEGACY_DRAWS=t=>t===0?35:t===AETHERITE?49:21;
function oreRng(x,z,t){
 let s=((Math.imul(Math.round(x*131),374761393)^Math.imul(Math.round(z*131),668265263)^Math.imul(t+1,2246822519))>>>0)||1;
 return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296};
}
// A real termination is a shoulder and a small cap of flat faces, never a point.
function crystalGeo(r,h){return new THREE.LatheGeometry(
 [[r*.80,0],[r,h*.15],[r*.96,h*.60],[r*.46,h*.90],[r*.12,h]].map(a=>new THREE.Vector2(a[0],a[1])),6)}
function needleGeo(r,h){return new THREE.LatheGeometry(
 [[r,0],[r*.9,h*.74],[0,h]].map(a=>new THREE.Vector2(a[0],a[1])),4)}
function prismGeo(r,h){return new THREE.CylinderGeometry(r,r*1.05,h,6)}
function blockGeo(w,h,d,bev){
 const sh=new THREE.Shape();
 sh.moveTo(-w/2,-d/2);sh.lineTo(w/2,-d/2);sh.lineTo(w/2,d/2);sh.lineTo(-w/2,d/2);sh.closePath();
 const g=new THREE.ExtrudeGeometry(sh,{depth:h,bevelEnabled:true,bevelSize:bev,
  bevelThickness:bev,bevelSegments:1,curveSegments:1});
 g.rotateX(-Math.PI/2);g.translate(0,bev,0);return g;
}
// What makes a shape read as cut mineral rather than coloured plastic: one flat
// colour per facet. Flat shading alone won't do it - the geometry has to go
// non-indexed so a triangle's three corners can share a colour.
function facetShade(geo,o){
 const g=geo.toNonIndexed();g.computeBoundingBox();
 const bb=g.boundingBox,pos=g.attributes.position;
 const span=Math.max(1e-6,bb.max.y-bb.min.y),col=new Float32Array(pos.count*3),c=new THREE.Color();
 for(let i=0;i<pos.count;i+=3){
  const y=(pos.getY(i)+pos.getY(i+1)+pos.getY(i+2))/3;
  const cx=(pos.getX(i)+pos.getX(i+1)+pos.getX(i+2))/3;
  const cz=(pos.getZ(i)+pos.getZ(i+1)+pos.getZ(i+2))/3;
  const t=(y-bb.min.y)/span,j=Math.sin(Math.atan2(cz,cx)*4.1+y*7.3)*.5+.5;
  c.setHSL(((o.hue+(j-.5)*o.spread+t*o.rise)%1+1)%1,
   THREE.MathUtils.clamp(o.sat+(j-.5)*.10,0,1),
   THREE.MathUtils.clamp(o.lo+(o.hi-o.lo)*t+(j-.5)*o.vary,0,1));
  for(let k=0;k<3;k++){col[(i+k)*3]=c.r;col[(i+k)*3+1]=c.g;col[(i+k)*3+2]=c.b}
 }
 g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));if(g!==geo)geo.dispose();return g;
}
function mineralShade(geo,hex){
 const hsl={};new THREE.Color(hex).getHSL(hsl);
 const lo=Math.max(.10,hsl.l*.58),hi=Math.max(lo+.10,Math.min(.92,hsl.l*1.25));
 return facetShade(geo,{hue:hsl.h,sat:Math.min(.95,hsl.s*1.06),spread:.045,rise:.018,vary:.09,lo,hi});
}
// Aetherite alone sweeps the whole cyan-to-violet arc; that is what keeps it
// looking rare next to everything else.
function iridShade(geo){return facetShade(geo,{hue:.50,sat:.58,spread:.20,rise:.30,vary:.10,lo:.54,hi:.76})}
const oreMats={};
function facetMat(hex,lift){
 const key='f'+hex+lift;
 return oreMats[key]??=lightMaterial(new THREE.MeshStandardMaterial({color:0xffffff,
  vertexColors:true,roughness:.74,flatShading:true,emissive:hex,emissiveIntensity:lift}));
}
let iridMaterial=null;
function iridMat(){
 return iridMaterial??=lightMaterial(new THREE.MeshPhysicalMaterial({color:0xffffff,
  vertexColors:true,flatShading:true,roughness:.28,metalness:.06,
  iridescence:1,iridescenceIOR:1.9,iridescenceThicknessRange:[140,620],
  clearcoat:.55,clearcoatRoughness:.3}));
}
function ore(geo,hex,parent,irid){
 const m=new THREE.Mesh(irid?iridShade(geo):mineralShade(geo,hex),irid?iridMat():facetMat(hex,.12));
 m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
}

// ---- the seven habits --------------------------------------------------
const ARRANGE=[{a:0,r:.00,h:1.00,lean:.00},{a:42,r:.26,h:.70,lean:.16},
 {a:155,r:.30,h:.82,lean:.19},{a:248,r:.22,h:.47,lean:.13},{a:312,r:.33,h:.38,lean:.24},
 {a:18,r:.30,h:.86,lean:.26},{a:96,r:.20,h:1.00,lean:.10}];
function habitPrismatic(g,c,R,K){
 const out=[];
 for(const p of ARRANGE){
  const h=(1.45+p.h*1.70)*K*(.92+R()*.16),r=(.19+p.h*.11)*K;
  const a=(p.a+R()*14)*Math.PI/180,m=ore(crystalGeo(r,h),c,g);
  m.position.set(Math.cos(a)*p.r*K,0,Math.sin(a)*p.r*K);
  m.rotation.set(Math.sin(a)*p.lean,a,-Math.cos(a)*p.lean);
  out.push(m);
 }
 return out;
}
function habitBlock(g,c,R,K){
 // The smallest habit in the set, and the one the whole redesign started from.
 // Bulk goes mostly upward so it stays a chunky mass rather than a wide slab.
 const out=[],SX=1.45,SY=2.30,SR=1.45;
 for(const b of [[0,.00,.00,.92,.80,.78,.35],[1,.42,.22,.62,.52,.56,1.1],[2,-.30,.40,.54,.40,.48,-.7]]){
  const m=ore(blockGeo(b[3]*SR*K*(.9+R()*.2),b[4]*SY*K,b[5]*SR*K,.07*SR),c,g);
  m.position.set(b[1]*SX*K,0,b[2]*SX*K);m.rotation.y=b[6]+R()*.4;m.rotation.z=b[0]===2?.1:0;
  out.push(m);
 }
 for(const p of [[.30,-.26,.62,.46],[-.42,.16,.50,.34],[.10,.46,.42,.30]]){
  const m=ore(crystalGeo(p[3]*.40*SR*K,p[2]*.80*SY*K),c,g);
  m.position.set(p[0]*SX*K,.30*SY*K,p[1]*SX*K);m.rotation.set(.34,p[0]*3+R(),-.22);
  out.push(m);
 }
 return out;
}
function habitNuggets(g,c,R,K){
 const out=[];
 for(const s of [[.00,.00,.82,.74,.4],[.60,-.26,.56,.82,1.9],[-.44,.38,.60,.70,3.1],
                 [.22,.56,.38,.86,.9],[-.56,-.32,.34,.80,2.4]]){
  const geo=new THREE.DodecahedronGeometry(s[2]*K*(.9+R()*.2),0);
  geo.scale(1.14,s[3],1.14);
  const m=ore(geo,c,g);
  m.position.set(s[0]*.86*K,s[2]*s[3]*.86*K,s[1]*.86*K);
  m.rotation.set(s[4]*.28,s[4]+R(),s[4]*.18);
  out.push(m);
 }
 for(const b of [[.22,-.10,1.15,.30],[-.20,.16,.86,-2.3]]){
  const m=ore(crystalGeo(.15*K,b[2]*K),c,g);
  m.position.set(b[0]*K,.62*K,b[1]*K);
  m.rotation.set(Math.sin(b[3])*.42,b[3],-Math.cos(b[3])*.42);
  out.push(m);
 }
 return out;
}
function habitAcicular(g,c,R,K){
 const out=[],N=30,UPV=new THREE.Vector3(0,1,0);
 const nub=ore(new THREE.DodecahedronGeometry(.17*K,0),c,g);nub.position.y=.10*K;out.push(nub);
 for(let i=0;i<N;i++){
  const a=i*GOLD+R()*.3,y=1.00-(i/(N-1))*.94,s2=Math.sqrt(Math.max(0,1-y*y));
  const dir=new THREE.Vector3(Math.cos(a)*s2,y,Math.sin(a)*s2).normalize();
  const h=(1.15+y*.65+((i*37)%11)/11*.60)*K;
  const m=ore(needleGeo((.080+((i*53)%7)/7*.048)*K,h),c,g);
  m.position.set(dir.x*.07*K,(.10+dir.y*.07)*K,dir.z*.07*K);
  m.quaternion.setFromUnitVectors(UPV,dir);
  out.push(m);
 }
 return out;
}
function habitDrusy(g,c,R,K){
 const out=[],H=2.90*K,Rr=.82*K,UPV=new THREE.Vector3(0,1,0);
 out.push(ore(crystalGeo(Rr,H),c,g));
 for(let i=0;i<26;i++){
  const t=.16+(i/26)*.78,a=i*GOLD+R()*.25,r=Rr*(1-t*.34)*.85;
  const el=-.25+((i*37)%13)/13*1.20;
  const dir=new THREE.Vector3(Math.cos(a),el,Math.sin(a)).normalize();
  const m=ore(crystalGeo((.27+((i*29)%5)/5*.09)*K,(.72+((i*53)%9)/9*.58)*K),c,g);
  m.position.set(Math.cos(a)*r,t*H,Math.sin(a)*r);
  m.quaternion.setFromUnitVectors(UPV,dir);
  out.push(m);
 }
 for(let i=0;i<5;i++){
  const a=i*GOLD+.6+R()*.3;
  const dir=new THREE.Vector3(Math.cos(a)*.42,1,Math.sin(a)*.42).normalize();
  const m=ore(crystalGeo(.25*K,(.65+(i%3)*.18)*K),c,g);
  m.position.set(Math.cos(a)*.12*K,H*.93,Math.sin(a)*.12*K);
  m.quaternion.setFromUnitVectors(UPV,dir);
  out.push(m);
 }
 return out;
}
function habitMatrix(g,c,R,K,matHex){
 const out=[],crys=darken(c,.26);
 for(const b of [[.00,.00,.86,.46,.5],[.56,.30,.54,.34,2.1],[-.50,-.22,.58,.32,3.4],[.22,-.54,.44,.26,1.2]]){
  const geo=new THREE.DodecahedronGeometry(b[2]*K*(.9+R()*.2),0);
  geo.scale(1.12,b[3]/b[2],1.12);
  const m=ore(geo,matHex,g);
  m.position.set(b[0]*.90*K,b[3]*.58*K,b[1]*.90*K);m.rotation.set(b[4]*.22,b[4]+R(),b[4]*.15);
  out.push(m);
 }
 for(const q of [[.06,.02,.30,.86,.44,.10],[.58,-.26,.21,.54,.30,.30],[-.46,.30,.23,.60,.28,-.26],
                 [.28,.50,.17,.42,.24,.42],[-.22,-.48,.19,.46,.22,-.18]]){
  const m=ore(prismGeo(q[2]*K,q[3]*3.70*K),crys,g);
  m.position.set(q[0]*K,(q[4]+q[3]*3.70*.5)*K,q[1]*K);
  m.rotation.set(q[5]*.26,q[0]*4+R(),q[5]*.16);
  out.push(m);
 }
 return out;
}
// Basalt cools into packed hexagonal columns - the Giant's Causeway. Flat
// tops and tight packing, with heights stepping unevenly across the cluster.
// Native metals grow dendritically - branching fronds, like frost on glass.
// Side branches are placed along each stem's own direction, so they stay
// attached however far the stem leans.
function habitDendritic(g,c,R,K){
 const out=[],UPV=new THREE.Vector3(0,1,0);
 for(let st=0;st<6;st++){
  const a=st*GOLD+R()*.4,lean=.15+(st%3)*.07;
  const dir=new THREE.Vector3(Math.cos(a)*Math.sin(lean),Math.cos(lean),Math.sin(a)*Math.sin(lean)).normalize();
  const base=new THREE.Vector3(Math.cos(a)*(.14+(st%2)*.15)*K,0,Math.sin(a)*(.14+(st%2)*.15)*K);
  const stemH=(2.35+(st%3)*.42)*K;
  const stem=ore(prismGeo(.145*K,stemH),c,g);
  stem.position.copy(base);stem.quaternion.setFromUnitVectors(UPV,dir);
  out.push(stem);
  const side=new THREE.Vector3().crossVectors(dir,UPV).normalize();
  for(let b=0;b<5;b++){
   const t=(.24+b*.15)*stemH,sgn=b%2?1:-1;
   const bdir=dir.clone().addScaledVector(side,sgn*(.85+R()*.25)).normalize();
   const m=ore(prismGeo(.098*K,(.62-b*.065)*K),c,g);
   m.position.copy(base).addScaledVector(dir,t);
   m.quaternion.setFromUnitVectors(UPV,bdir);
   out.push(m);
  }
 }
 return out;
}
// Tabular: flat plates standing on edge and fanned, overlapping at the foot so
// they read as one splayed mass rather than separate cards.
function habitTabular(g,c,R,K){
 const out=[];
 for(let i=0;i<7;i++){
  const a=i*GOLD+R()*.3,rad=(.12+(i%3)*.13)*K;
  const th=(.145+((i*31)%4)/4*.065)*K,h=(2.05-i*.12)*K,w=(1.12-i*.06)*K;
  const tilt=.14+(i%4)*.06;
  const m=ore(blockGeo(th,h,w,.03),c,g);
  m.position.set(Math.cos(a)*rad,0,Math.sin(a)*rad);
  m.rotation.set(Math.sin(a)*tilt,a,-Math.cos(a)*tilt);
  out.push(m);
 }
 return out;
}
function habitColumnar(g,c,R,K){
 const out=[];
 for(let i=0;i<8;i++){
  const a=i*GOLD+R()*.25;
  const h=(1.45+((i*37)%7)/7*2.25)*K,w=(.30+((i*53)%5)/5*.12)*K;
  const rad=(.14+Math.sqrt(i/8)*.52)*K;
  const m=ore(prismGeo(w,h),c,g);
  m.position.set(Math.cos(a)*rad,h/2,Math.sin(a)*rad);
  m.rotation.set((R()-.5)*.10,R()*6,(R()-.5)*.10);
  out.push(m);
 }
 return out;
}
function habitBotryoidal(g,c,R,K){
 // Silicon reads as a mound, so it carries its bulk upward: bulbs grow and the
 // stack climbs faster than it spreads, or it would overrun its neighbours.
 const out=[],SX=1.35,SY=2.05,SR=1.60;
 for(const b of [[.00,.42,.00,.56],[.52,.34,.18,.46],[-.44,.30,.26,.42],[.10,.28,-.52,.40],
                 [.22,.78,.14,.34],[-.26,.70,-.06,.30],[.50,.64,-.22,.26],[-.52,.58,.40,.24],
                 [.02,.96,-.30,.26],[-.14,1.08,.20,.20],[.36,.98,.34,.18],[.62,.40,.48,.17],
                 [-.60,.36,-.22,.16],[.28,.18,.52,.19],[-.20,.20,-.58,.17],[.10,1.26,.02,.17]]){
  const geo=new THREE.IcosahedronGeometry(b[3]*SR*K*(.92+R()*.16),b[3]>.22?1:0);
  geo.scale(1,.86,1);
  const m=ore(geo,c,g);
  m.position.set(b[0]*SX*K,b[1]*SY*K,b[2]*SX*K);
  m.rotation.set(b[0]*2,b[2]*3+R(),b[1]);
  out.push(m);
 }
 return out;
}
function habitBloom(g,c,R,K){
 const out=[];
 for(const b of [[8,.52,1.30,.26,.92],[62,.64,1.02,.22,1.02],[118,.44,1.38,.28,.84],
                 [176,.60,.94,.21,1.00],[224,.48,1.18,.25,.90],[288,.66,.86,.20,1.06],
                 [330,.40,1.06,.23,.88]]){
  const a=(b[0]+R()*12)*Math.PI/180,tilt=b[4];
  const m=ore(crystalGeo(b[3]*K,b[2]*.92*K),c,g,true);
  m.position.set(Math.cos(a)*b[1]*.85*K,.08*K,Math.sin(a)*b[1]*.85*K);
  m.rotation.set(Math.sin(a)*tilt,-a,-Math.cos(a)*tilt);
  out.push(m);
 }
 for(const q of [[0,.00,.78],[70,.17,.58],[212,.19,.48]]){
  const a=q[0]*Math.PI/180;
  const m=ore(crystalGeo(.19*K,q[2]*K),c,g,true);
  m.position.set(Math.cos(a)*q[1]*K,.05*K,Math.sin(a)*q[1]*K);
  m.rotation.set(Math.sin(a)*.22,a,-Math.cos(a)*.22);
  out.push(m);
 }
 for(const q of [[.46,.30,1.1],[-.40,-.34,2.6],[.10,-.52,.3]]){
  const m=ore(crystalGeo(.07*K,.30*K),AETHER_SHARD,g);
  m.position.set(q[0]*K,.12*K,q[1]*K);m.rotation.set(.9,q[2],-.5);
  out.push(m);
 }
 return out;
}
// One habit per mineral. Within any planet the three minerals never repeat a
// silhouette; across planets they reuse freely. Slots 10-15 are the Cinder and
// Veylorn minerals, ready for when those planets land.
const ORE_HABIT=['block','nuggets','botryoidal','matrix','dendritic','drusy','acicular',
 'tabular','columnar','prismatic','crust','shards','ember','voidplate','rimefrost','starmetal','bloom'];
// Tourmaline on feldspar: near-black prisms set in a white host rock. The
// prisms take a heavily darkened cast of the mineral's own colour, so they
// read almost black while still belonging to it; the field's ring keeps the
// full colour, which is what ties it back to the HUD.
const MATRIX_ROCK='#ece9e4';
const darken=(hex,k)=>'#'+[1,3,5].map(i=>Math.min(255,Math.max(0,Math.round(parseInt(hex.substr(i,2),16)*k)))
 .toString(16).padStart(2,'0')).join('');
// ---- the three Cinder habits -------------------------------------------
// Sulphur grows where volcanic gas meets cold rock: a low crusted mound,
// encrusted all over with small bright blocky crystals, with a handful of the
// stubby bipyramids sulphur is actually known for standing proud of it. The
// only habit in the game that is wider than it is tall, which is what keeps a
// sulphur field readable at a glance from across a ridge.
function habitCrust(g,c,R,K){
 const out=[],crust=darken(c,.72);
 for(const b of [[.00,.00,.96,.40],[.62,.26,.70,.30],[-.56,.34,.66,.28],
                 [.30,-.62,.60,.26],[-.34,-.56,.62,.25],[.06,.70,.52,.22]]){
  const geo=new THREE.DodecahedronGeometry(b[2]*K*(.92+R()*.16),0);
  geo.scale(1.22,b[3]/b[2]*1.1,1.22);
  const m=ore(geo,crust,g);
  m.position.set(b[0]*.92*K,b[3]*.42*K,b[1]*.92*K);
  m.rotation.set(R()*.3,R()*6,R()*.3);
  out.push(m);
 }
 // Blocky encrustation, densest over the mound's shoulders.
 for(let i=0;i<22;i++){
  const a=i*GOLD+R()*.3,r=(.10+((i*31)%9)/9*.88)*K;
  const sz=(.17+((i*23)%7)/7*.13)*K;
  const m=ore(blockGeo(sz*1.5,sz*1.25,sz*1.4,sz*.22),c,g);
  m.position.set(Math.cos(a)*r,(.30+((i*17)%5)/5*.26)*K,Math.sin(a)*r);
  m.rotation.set(R()*.5-.25,a,R()*.5-.25);
  out.push(m);
 }
 // Stubby bipyramids: short, fat, unmistakably sulphur.
 for(const q of [[.00,.00,.42,.90],[.52,-.22,.31,.66],[-.44,.28,.33,.70],[.18,.54,.27,.58]]){
  const top=ore(new THREE.OctahedronGeometry(q[2]*K,0),c,g);
  top.scale.y=q[3]/q[2]*.95;
  top.position.set(q[0]*K,(.52+q[3]*.42)*K,q[1]*K);
  top.rotation.y=R()*6;
  out.push(top);
 }
 return out;
}
// Obsidian is volcanic glass. It has no crystal habit at all - it breaks, in
// broad conchoidal flakes with razor edges. So this is the one habit built from
// flat tilted blades rather than anything grown: big plates shouldered into the
// ground at angles, as if something shattered here and the pieces stuck.
// VOIDGLASS: flat angular plates of near-black glass, overlapping and leaning
// out of the ground like broken window panes, with violet catching the edges.
function habitVoidplate(g,c,R,K){
 const out=[],glass=darken(c,.66),edge=darken(c,1.3),deep=darken(c,.4);
 for(const b of [[0,.00,1.70,2.10,.13],[66,.50,1.28,1.62,.11],[150,.44,1.46,1.86,.12],
                 [232,.58,1.04,1.34,.10],[304,.38,1.22,1.52,.10]]){
  const a=(b[0]+R()*18)*Math.PI/180;
  const m=ore(blockGeo(b[2]*K,b[3]*K,b[4]*K,b[4]*.45*K),glass,g);
  m.position.set(Math.cos(a)*b[1]*.7*K,.02*K,Math.sin(a)*b[1]*.7*K);
  // Leaning well over, so the plates read as sheets rather than blocks.
  m.rotation.set(.55+R()*.35,-a+R()*.3,Math.sin(a)*.42);
  out.push(m);
  // A bright sliver along the top edge: the violet highlight.
  const lip=ore(blockGeo(b[2]*.58*K,b[3]*.2*K,b[4]*.5*K,b[4]*.2*K),edge,g);
  lip.position.copy(m.position);lip.position.y+=b[3]*.52*K;
  lip.rotation.copy(m.rotation);
  out.push(lip);
 }
 for(let i=0;i<6;i++){
  const a=i*GOLD+R()*.4,r=(.6+((i*23)%5)/5*.5)*K,sz=(.15+((i*17)%4)/4*.13)*K;
  const m=ore(blockGeo(sz*2.3,sz*.5,sz*1.5,sz*.2),i%2?deep:glass,g);
  m.position.set(Math.cos(a)*r,sz*.3,Math.sin(a)*r);
  m.rotation.set(.1+R()*.3,a,R()*.5-.25);
  out.push(m);
 }
 return out;
}
// RIME: frost that has grown rather than fallen. Fine needles fanning up and
// outward from a low pale base, like hoar on a fence wire.
function habitRimefrost(g,c,R,K){
 const out=[],frost=c,pale=darken(c,1.0),core=darken(c,.72);
 const base=ore(new THREE.DodecahedronGeometry(.6*K,0),core,g);
 base.scale.set(1.5,.5,1.5);base.position.y=.16*K;out.push(base);
 for(let i=0;i<16;i++){
  const a=i*GOLD+R()*.25;
  const lean=.45+((i*13)%5)/5*.55;
  const h=(.9+((i*31)%7)/7*1.5)*K;
  const n=ore(new THREE.ConeGeometry((.08+((i*11)%4)/4*.07)*K,h,4,1),i%3?frost:pale,g);
  const r=(.18+((i*19)%6)/6*.62)*K;
  n.position.set(Math.cos(a)*r,h*.42+.1*K,Math.sin(a)*r);
  n.rotation.set(Math.sin(a)*lean*.5,a,-Math.cos(a)*lean*.5);
  out.push(n);
 }
 return out;
}
// STARMETAL: not a crystal that grew but one that cooled - tall faceted spars
// with a metallic sheen, a pale gold heart and ice-blue light along the facets.
function habitStarmetal(g,c,R,K){
 const out=[],metal=c,bright='#f3e6b8',cool='#bfe6ff';
 for(const b of [[0,.00,2.55,.40],[88,.52,1.85,.32],[196,.46,2.15,.35],[286,.58,1.45,.28]]){
  const a=(b[0]+R()*16)*Math.PI/180,h=b[2]*K;
  const spar=ore(new THREE.OctahedronGeometry(b[3]*K,0),metal,g);
  spar.scale.set(1,h/(b[3]*K)*.62,1);
  spar.position.set(Math.cos(a)*b[1]*.66*K,h*.42,Math.sin(a)*b[1]*.66*K);
  spar.rotation.set(Math.sin(a)*.16,a,-Math.cos(a)*.16);
  out.push(spar);
  // A cap that catches the light, alternating warm and cold.
  const cap=ore(new THREE.OctahedronGeometry(b[3]*.42*K,0),(b[0]/88)%2?cool:bright,g);
  cap.position.copy(spar.position);cap.position.y+=h*.34;
  cap.rotation.copy(spar.rotation);
  out.push(cap);
 }
 for(let i=0;i<7;i++){
  const a=i*GOLD+R()*.3,r=(.55+((i*27)%5)/5*.45)*K,sz=(.13+((i*21)%4)/4*.1)*K;
  const m=ore(new THREE.OctahedronGeometry(sz,0),i%3?metal:bright,g);
  m.position.set(Math.cos(a)*r,sz*.8,Math.sin(a)*r);
  m.rotation.set(R()*.8,a,R()*.8);
  out.push(m);
 }
 return out;
}
function habitShards(g,c,R,K){
 const out=[],glass=darken(c,1.0),deep=darken(c,.55);
 for(const b of [[0,.00,.00,1.30,2.92,.09,.22],[72,.56,.20,.92,2.18,.07,.40],
                 [168,.46,-.44,1.06,2.46,.08,-.33],[248,.62,.12,.78,1.74,.06,.46],
                 [312,.40,.52,.86,1.96,.07,-.28]]){
  const a=(b[0]+R()*14)*Math.PI/180;
  const blade=blockGeo(b[3]*K,b[4]*K,b[5]*K,b[5]*.5*K);
  const m=ore(blade,glass,g);
  m.position.set(Math.cos(a)*b[1]*.72*K,.02*K,Math.sin(a)*b[1]*.72*K);
  m.rotation.set(Math.sin(a)*b[6],-a+R()*.3,-Math.cos(a)*b[6]);
  out.push(m);
 }
 // Spall: the small sharp flakes that come off a struck core.
 for(let i=0;i<9;i++){
  const a=i*GOLD+R()*.4,r=(.52+((i*29)%7)/7*.52)*K;
  const sz=(.16+((i*19)%5)/5*.16)*K;
  const m=ore(blockGeo(sz*1.9,sz*1.5,sz*.55,sz*.3),i%3?glass:deep,g);
  m.position.set(Math.cos(a)*r,sz*.6,Math.sin(a)*r);
  m.rotation.set(.9+R()*.6,a,R()*.8-.4);
  out.push(m);
 }
 return out;
}
// Ember is clinker still holding its heat: a dark porous core with short, thick,
// outward-leaning facets, lit from between them. The glow is carried by the
// emissive material the engine already caches, not by any new shader.
function habitEmber(g,c,R,K){
 const out=[],crust=darken(c,.34),hot=c;
 const core=ore(new THREE.DodecahedronGeometry(.74*K,0),crust,g);
 core.scale.set(1.14,.94,1.14);core.position.y=.56*K;core.rotation.y=R()*6;
 out.push(core);
 // Thick radiating facets - a coal bursting, not a stack of blocks.
 for(const b of [[12,.58,1.76,.31,.62],[66,.50,1.42,.27,.74],[124,.62,1.95,.33,.54],
                 [182,.46,1.26,.25,.80],[238,.56,1.63,.29,.66],[296,.52,1.50,.28,.70],
                 [340,.44,1.18,.24,.84]]){
  const a=(b[0]+R()*10)*Math.PI/180,tilt=b[4];
  const m=ore(crystalGeo(b[3]*K,b[2]*K),b[0]%72<36?hot:crust,g);
  m.position.set(Math.cos(a)*b[1]*.80*K,.46*K,Math.sin(a)*b[1]*.80*K);
  m.rotation.set(Math.sin(a)*tilt,-a,-Math.cos(a)*tilt);
  out.push(m);
 }
 // The live coals: small, glowing, tucked between the facets.
 for(const q of [[.00,.00,1.18],[.42,.30,.86],[-.38,.34,.80],[.22,-.46,.76]]){
  const m=ore(new THREE.OctahedronGeometry(q[2]*.26*K,0),hot,g);
  m.position.set(q[0]*K,(.80+q[2]*.26)*K,q[1]*K);
  m.rotation.set(R(),R()*6,R());
  m.material=mat(hot,true);
  out.push(m);
 }
 return out;
}
function buildOre(g,type,x,z,big){
 const R=oreRng(x,z,type),K=big?1.18:1,c=colors[type];
 switch(ORE_HABIT[type]||'prismatic'){
  case 'block':      return habitBlock(g,c,R,K);
  case 'nuggets':    return habitNuggets(g,c,R,K);
  case 'botryoidal': return habitBotryoidal(g,c,R,K);
  case 'columnar':   return habitColumnar(g,c,R,K);
  case 'dendritic':  return habitDendritic(g,c,R,K);
  case 'tabular':    return habitTabular(g,c,R,K);
  case 'matrix':     return habitMatrix(g,c,R,K,MATRIX_ROCK);
  case 'drusy':      return habitDrusy(g,c,R,K);
  case 'acicular':   return habitAcicular(g,c,R,K);
  case 'bloom':      return habitBloom(g,c,R,K);
  case 'crust':      return habitCrust(g,c,R,K);
  case 'voidplate':  return habitVoidplate(g,c,R,K);
  case 'rimefrost':  return habitRimefrost(g,c,R,K);
  case 'starmetal':  return habitStarmetal(g,c,R,K);
  case 'shards':     return habitShards(g,c,R,K);
  case 'ember':      return habitEmber(g,c,R,K);
  default:           return habitPrismatic(g,c,R,K);
 }
}
// showOre animates each piece's height and sinks it as it shrinks, so every
// piece has to keep its base planted and its own full height on record.
function cacheOre(d){
 for(const m of d.ore){m.geometry.computeBoundingBox();const bb=m.geometry.boundingBox;
  m.userData.fullH=(bb.max.y-bb.min.y)*m.scale.y;m.userData.baseY=m.position.y;
  m.userData.baseSy=m.scale.y;m.userData.minY=bb.min.y*m.scale.y}
}
// Landmark fields are picked after every deposit exists, so their ore is built
// a second time at landmark proportions rather than crudely rescaled.
function rebuildOre(d,big){
 for(const m of d.ore){m.removeFromParent();m.geometry.dispose()}
 d.ore=buildOre(d.g,d.type,d.x,d.z,big);
 if(big)for(const m of d.ore)m.scale.y*=1.22;
 d.oreFill=undefined;cacheOre(d);
}
function deposit(x,z,type){
 let g=new THREE.Group();g.position.set(x,height(x,z),z);scene.add(g);
 cyl(1.35,1.65,.23,'#415d63',g,0,.1,0,9);
 const built=buildOre(g,type,x,z,false);
 let ring=mesh(new THREE.TorusGeometry(1.75,.05,5,40),colors[type],g);
 ring.rotation.x=Math.PI/2;ring.position.y=.14;ring.visible=false;
 for(let i=0;i<LEGACY_DRAWS(type);i++)rand();   // hand the world stream back untouched
 let d={x,z,type,g,ring,ore:built,total:30,regrowth:45,remaining:30,readyAt:0,seen:false,worked:false};
 cacheOre(d);
 deposits.push(d);blockers.push({x,z,r:.95,field:d});return d}
for(let [x,z,t] of [[-8,11,0],[1,4,0],[-13,0,1],[-17,-8,1],[8,8,2],[8,-12,2]])deposit(x,z,t);
for(let ri of [1,2])for(let [j,xy] of [[0,[-6,4]],[0,[-9,-4]],[1,[6,4]],[1,[9,-4]],[2,[0,-8]],[2,[4,-12]]]){let n=offsetNormal(regions[ri].n,...xy),arc=Math.acos(n.y)*18,l=Math.hypot(n.x,n.z);deposit(n.x/l*arc,n.z/l*arc,regions[ri].minerals[j])}

// Append fields so saved field IDs and helper assignments remain stable.
for(let [x,z,t] of [[-15,15,0],[-3,19,0],[5,16,0],[-22,7,0],[-24,-3,1],[-23,-12,1],[-12,-24,1],[10,19,2],[-4,-20,2]])deposit(x,z,t);
// Retain each field's identity and asteroid while distributing across its entire surface.
for(let d of deposits)d.region=regionIndex(normalAt(d.x,d.z));
for(let ri of [1,2])for(let type of regions[ri].minerals)for(let j=0;j<3;j++){let n=regions[ri].landing,arc=Math.acos(n.y)*18,l=Math.hypot(n.x,n.z);deposit(n.x/l*arc,n.z/l*arc,type).region=ri}
// Exactly one permanent large outcrop per mineral across the Kestrel system.
for(let type=0;type<7;type++){let d=deposits.filter(d=>d.type===type).at(-1);d.large=true;d.total=90;d.remaining=90;d.regrowth=60;rebuildOre(d,true);d.g.children[0].geometry.scale(1.15,1,1.15)}
for(let ri=0;ri<3;ri++){
let fields=deposits.filter(d=>d.region===ri),anchors=regions[ri].minerals.map(type=>fields.find(d=>d.type===type)),placed=anchors.map(d=>normalAt(d.x,d.z));
let candidates=[];for(let i=0;i<600;i++){let y=1-2*(i+.5)/600,a=i*2.399963229728653+ri*.7,n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a));if(distance(n,regions[ri].landing)<7||!terrainWalkable(n))continue;if(blockers.some(b=>!b.field&&distance(n,normalAt(b.x,b.z))<b.r+2.8))continue;candidates.push(n)}
let remaining=fields.filter(d=>!anchors.includes(d)).sort((a,b)=>fields.filter(d=>d.type===a.type).indexOf(a)-fields.filter(d=>d.type===b.type).indexOf(b)||a.type-b.type);
for(let d of remaining){let best=null,score=-1;for(let n of candidates){let clearance=Math.min(...placed.map(p=>distance(n,p)));if(clearance>score){score=clearance;best=n}}if(!best)throw Error('No field placement');placed.push(best);let arc=Math.acos(best.y)*18,l=Math.hypot(best.x,best.z);d.x=best.x/l*arc;d.z=best.z/l*arc;d.g.position.set(d.x,0,d.z);let blocker=blockers.find(b=>b.field===d);blocker.x=d.x;blocker.z=d.z;}
}
// A short hand-authored gathering circuit. Keep IDs and all far-side fields intact.
const gatheringFields=[deposits[0],deposits[2],deposits[4]];
for(let [i,xy] of [[0,[-8,11]],[1,[-12,13]],[2,[-13,24]]]){let d=gatheringFields[i];d.x=xy[0];d.z=xy[1];d.g.position.set(d.x,0,d.z);d.regenSeconds=45;let b=blockers.find(b=>b.field===d);b.x=d.x;b.z=d.z;}
// Add nine more fields per body, filling gaps without relocating existing fields.
for(let ri=0;ri<3;ri++){
  let placed=deposits.filter(d=>d.region===ri).map(d=>normalAt(d.x,d.z));
  for(let j=0;j<9;j++){
    let best=null,score=-1;
    for(let i=0;i<900;i++){
      let y=1-2*(i+.5)/900,a=i*2.399963229728653+ri*.7,n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a));
      if(distance(n,regions[ri].landing)<8||!terrainWalkable(n))continue;
      if(blockers.some(b=>!b.field&&(b.region===undefined||b.region===ri)&&distance(n,normalAt(b.x,b.z))<b.r+3))continue;
      let clearance=Math.min(...placed.map(p=>distance(n,p)));if(clearance>score){best=n;score=clearance}
    }
    if(!best||score<4.5)throw Error('No clear mineral field placement');
    let arc=Math.acos(best.y)*18,l=Math.hypot(best.x,best.z);deposit(best.x/l*arc,best.z/l*arc,regions[ri].minerals[j%3]).region=ri;placed.push(best);
  }
}
// Extend the same visual vocabulary around both hemispheres.
for(let i=0;i<170;i++){let y=rand()*2-1,a=rand()*Math.PI*2,n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a));let arc=Math.acos(y)*18,l=Math.hypot(n.x,n.z);if(arc<27)continue;let x=n.x/l*arc,z=n.z/l*arc;rock(x,z,.35+rand()*.8,regionAt(n).color,false);if(i%3===0){let g=new THREE.Group();g.position.set(x,0,z);scene.add(g);for(let k=0;k<3;k++){let f=mesh(new THREE.ConeGeometry(.22,.9+rand()*.7,5),'#4caaa0',g);f.position.set((k-1)*.2,.45,0);f.rotation.z=(k-1)*.4}}}

for(let i=0;i<7;i++){let m=rock(-34+i*.8,8+Math.sin(i)*2,1,'#a5a0bf',false);m.scale.y=2+Math.sin(i/6*Math.PI)*3}
for(let i=0;i<6;i++)rock(6+Math.cos(i)*3,49+Math.sin(i)*3,1.2,'#d0cfaf',false);
// Move only fields whose footprint conflicts with terrain or nearby obstacles.
// A lava-bound field sits in the pool's own basin, which is dished by design -
// it will never read as level ground, and it does not need to. Its site is
// decided by the pool, not by the flat-ground search every seam goes through.
const FIELD_LEVEL=.65,CINDER_FIELD_LEVEL=1.7,CINDER_FIELD_GAP=5;
function fieldFits(n,d){if(d.lava)return true;
 const tol=d.region>=CINDER_FIRST?CINDER_FIELD_LEVEL:FIELD_LEVEL;
 if(distance(n,regions[d.region].landing)<6)return false;const h0=surfaceFor(n,d.region);for(let i=0;i<12;i++){let p=offsetNormal(n,Math.cos(i*Math.PI/6)*2.1,Math.sin(i*Math.PI/6)*2.1);if(!terrainWalkable(p,d.region)||Math.abs(surfaceFor(p,d.region)-h0)>tol)return false;if(blockers.some(b=>b.field!==d&&!(d.lava&&b.lava===d.lava)&&(b.field?sameSurface(b.field.region,d.region):b.region===undefined?d.region<CINDER_FIRST:sameSurface(b.region,d.region))&&distance(p,b.n??normalAt(b.x,b.z))<b.r+.5))return false}return terrainWalkable(n,d.region)}
for(let d of deposits){let origin=normalAt(d.x,d.z);if(fieldFits(origin,d))continue;let best=null,score=Infinity;for(let i=0;i<4000;i++){let y=1-2*(i+.5)/4000,a=i*2.399963229728653,n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a)),dist=distance(origin,n);if(dist>=score||!fieldFits(n,d)||deposits.some(other=>other!==d&&other.region===d.region&&distance(n,normalAt(other.x,other.z))<4.5))continue;best=n;score=dist}if(best){let arc=Math.acos(best.y)*18,l=Math.hypot(best.x,best.z);d.x=best.x/l*arc;d.z=best.z/l*arc;d.g.position.set(d.x,0,d.z);let b=blockers.find(b=>b.field===d);b.x=d.x;b.z=d.z}}
// Match Kestrel: 24 fields per destination. Append Vesper fields without moving saved IDs.
for(let j=0;j<24;j++){
 let type=7+j%3,best=null,score=Infinity;
 let preferred=offsetNormal(regions[3].landing,Math.cos(j*2.4)*(8+j*2),Math.sin(j*2.4)*(8+j*2));
 let probe={region:3};
 for(let i=0;i<1800;i++){let y=1-2*(i+.5)/1800,a=i*2.399963229728653,n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a)),dist=distance(n,preferred);if(dist>=score||!fieldFits(n,probe)||deposits.some(d=>d.region===3&&distance(n,normalAt(d.x,d.z))<5))continue;best=n;score=dist}
 if(!best)throw Error('Vesper field needs clear terrain');let arc=Math.acos(best.y)*18,l=Math.hypot(best.x,best.z);deposit(best.x/l*arc,best.z/l*arc,type).region=3;
}

for(let d of deposits.filter(d=>d.region===3))d.region=vesperRegion(normalAt(d.x,d.z));
for(let ri=3;ri<6;ri++){
 // Keep landing pads clear of inherited fields without moving those fields.
 if(deposits.some(d=>d.region===ri&&distance(normalAt(d.x,d.z),regions[ri].landing)<6)){
  for(let j=0;j<2000;j++){let a=j*2.4,n=offsetNormal(regions[ri].n,Math.cos(a)*(4+j*.02),Math.sin(a)*(4+j*.02));if(!terrainWalkable(n)||deposits.some(d=>d.region===ri&&distance(normalAt(d.x,d.z),n)<6))continue;regions[ri].landing=n;regions[ri].spawn=offsetNormal(n,0,3.8);break}
 }
 for(let type of [7,8,9])while(deposits.filter(d=>d.region===ri&&d.type===type).length<8){
  let best=null,score=Infinity;
  // Spread fields over the whole planet: take the candidate furthest from the pad
   // and from this planet's existing fields. Dot products stand in for arc distance
   // (monotonic in it) so the search stays cheap.
   const anchors=[regions[ri].landing.clone()];
   for(const d of deposits)if(d.region===ri)anchors.push(normalAt(d.x,d.z));
   const tooClose=Math.cos(5/R),padClear=Math.cos(9/R),ranked=[];
   for(let j=0;j<4000;j++){let y=1-2*(j+.5)/4000,a=j*2.399963229728653,n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a));
    if(n.dot(regions[ri].landing)>padClear)continue;
    let crowd=-2;for(const m of anchors)crowd=Math.max(crowd,n.dot(m));
    if(crowd>tooClose)continue;
    ranked.push({n,crowd});
   }
   ranked.sort((a,b)=>a.crowd-b.crowd);
   for(const c of ranked){if(fieldFits(c.n,{region:ri})){best=c.n;score=c.crowd;break}}
  if(!best)throw Error('Vesper region needs clear field terrain');let arc=Math.acos(best.y)*18,l=Math.hypot(best.x,best.z);deposit(best.x/l*arc,best.z/l*arc,type).region=ri;
 }
}
// VESPER PROGRESSION.
//
// All three Vesper worlds carried iridium, basalt and halide in equal measure,
// so arriving on the second and the third introduced nothing: the same three
// minerals, the same eight seams apiece. Each world now brings one of them in
// for the first time, and keeps what came before it:
//
//   Veyra     iridium                        - iridium is new here
//   Nyxara    basalt, iridium                - basalt is new here, no halide yet
//   Vantaris  halide, basalt, iridium        - halide is new here
//
// Only the TYPES are reassigned. Every field keeps the position it was given
// above and every world keeps its 24, so density, spacing and reachability are
// exactly what they were.
const VESPER_MIX=[[[7,16],[5,8]],[[8,16],[7,8]],[[9,8],[8,8],[7,8]]];
for(let ri=3;ri<6;ri++){
 const here=deposits.filter(d=>d.region===ri&&!d.rare);
 const want=[];
 for(const [type,count] of VESPER_MIX[ri-3])for(let i=0;i<count;i++)want.push(type);
 here.forEach((d,i)=>{
  const t=want[i];
  if(t===undefined||d.type===t)return;
  d.type=t;rebuildOre(d);
 });
}
// Three Aetherite seams on Nyxara only, appended last so every saved field index
// keeps pointing at the field it did before. They sit in a walkable band out from
// the pad - a real trip on foot, but never on the far side of the planet - and the
// furthest-from-everything pick keeps them apart and off the ordinary fields.
{
 const seams=[],NEAR=11,FAR=22;
 for(let k=0;k<3;k++){
  let best=null,score=-1;
  for(let i=0;i<2400;i++){
   const y=1-2*(i+.5)/2400,a=i*2.399963229728653+1.7,
         n=new THREE.Vector3(Math.sqrt(1-y*y)*Math.cos(a),y,Math.sqrt(1-y*y)*Math.sin(a)),
         pad=distance(n,regions[4].landing);
   if(pad<NEAR||pad>FAR)continue;
   const open=Math.min(pad,...seams.map(p=>distance(n,p)));
   if(open<=score)continue;
   if(seams.some(p=>distance(n,p)<10))continue;
   if(deposits.some(d=>d.region===4&&distance(n,normalAt(d.x,d.z))<5))continue;
   if(!fieldFits(n,{region:4}))continue;
   best=n;score=open;
  }
  if(!best)throw Error('Aetherite seam needs clear terrain');
  seams.push(best);
  const arc=Math.acos(best.y)*18,l=Math.hypot(best.x,best.z);
  const d=deposit(best.x/l*arc,best.z/l*arc,AETHERITE);
  d.region=4;d.rare=true;d.total=AETHER_TOTAL;d.remaining=AETHER_TOTAL;d.regrowth=AETHER_REGROW;
 }
}
function wrapObject(o){let x=o.position.x,z=o.position.z,offset=o.position.y,n=normalAt(x,z);o.position.copy(ground(n,offset));o.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(UP,n))}
for(let o of [...scene.children])if(!staticStart.has(o)&&o!==player.g)wrapObject(o);
for(let b of blockers)b.n=normalAt(b.x,b.z);for(let d of deposits){d.n=normalAt(d.x,d.z);d.region??=regionIndex(d.n);}base.n=normalAt(base.x,base.z);
for(let i=1;i<regions.length;i++){let r=regions[i],g=new THREE.Group();g.position.copy(ground(r.landing,0,i));g.quaternion.setFromUnitVectors(UP,r.landing);scene.add(g);cyl(2.3,2.6,.18,'#526b77',g,0,.09,0,24);box(.9,.8,.6,'#d4dbbf',g,0,.55,0);box(.7,.35,.05,'#8dd9d7',g,0,.85,.32);cyl(.045,.045,2.6,'#c9d5c1',g,-1.4,1.3,0);let light=mesh(new THREE.SphereGeometry(.18,8,6),'#d6f58d',g);light.position.set(-1.4,2.7,0);light.material=mat('#d6f58d',true);r.pad=g;blockers.push({n:r.landing,r:.65,region:i})}
function initRobot(r,n){r.n=n.clone();r.forward=new THREE.Vector3(0,0,1).projectOnPlane(n).normalize();if(r.forward.lengthSq()<.1)r.forward.set(1,0,0);pose(r,1);return r}
function pose(r,dt){r.forward.projectOnPlane(r.n).normalize();let right=new THREE.Vector3().crossVectors(r.n,r.forward).normalize(),q=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right,r.n,r.forward));r.g.quaternion.slerp(q,Math.min(1,dt*16));r.g.position.copy(ground(r.n,.05))}
initRobot(player,normalAt(-3,11));let back=new THREE.Vector3(0,0,1).projectOnPlane(player.n).normalize();
const homeNormal=normalAt(-4,9.5),mineNormal=normalAt(-6.5,10.7);
let camHeight=0;const camFollow=new THREE.Vector3(),CAM_SETTLE=1.6,CAM_BUMP=.85;
const workers=[],routeCache=new Map(),hopCache=new Map(),NAV_N=120,NAV_M=60;
let navGrid=null,pendingType=0,pendingRoute=null;let assembler=null,worker=null,built=false,buildTime=0,buildEndsAt=0,delivered=0;
// Basic processing on Kestrel: feed aluminum in, take ingots out.
const SMELT={cost:10,seconds:12,yield:1},SMELTER_AT={x:2.2,z:9};
// Smelting has to be learned before it can be built. The lifetime tally counts
// every scrap of aluminum that ever reached Sprocket, spent or not.
const SMELT_RESEARCH={need:5000,ms:5*60*1000},SMELTER_COST=[1200,500,0,0,0,0,0];
let aluminumLifetime=0,researchEndsAt=0,researchDone=false,smelterRevealed=false;
let smelterHelpSeen=false;
// Solar power: learned after smelting, then one panel is placed by hand and
// that is all the smelter needs. No cables, no distance, no consumption.
const SOLAR={ms:3*60*1000,cost:[800,350,300,0,0,0,0],r:.9,level:.55,reach:2.2};
let solarEndsAt=0,solarDone=false,solarPanel=null,placingSolar=false,solarGhost=null,solarGhostOk=false,solarGhostN=null;
const solarState={built:false,body:0,x:0,z:0};
function solarRunning(){return solarEndsAt>0&&Date.now()<solarEndsAt}
function solarSecondsLeft(){return Math.max(0,Math.ceil((solarEndsAt-Date.now())/1000))}
function solarReady(){return researchDone&&!solarDone&&!solarRunning()}
// The first construction project: a landing pad for the cargo craft that come
// later. Selecting a project only sets a goal - nothing is reserved or spent
// until the pad is actually placed.
const PAD={r:1.9,level:.6,reach:3.2,cost:[0,300,150,0,0,0,0],ingots:30};
// Cargo Spacecraft Mk I - the launch pad's first real payload. Unlike every other
// project it is not paid for in one lump: Sprocket walks loads out to the pad and
// the hull grows as they arrive, so the build is something you watch happen.
// Indices are the usual mineral ids: 1 copper, 3 titanium, 4 circuitry,
// 7 iridium, 16 aetherite. Aluminum ingots are counted separately, as always.
const SHIP={ingots:30,cost:[0,1500,0,1000,750,0,0,250,0,0,0,0,0,0,0,0,0],reach:3.4};
// Each material counts the same toward the hull. Weighting by raw units would let
// 3,000 copper drown out the 10 aetherite, and the rare mineral would never show
// on the progress bar.
const SHIP_STAGES=[{at:0,name:'Foundation'},{at:.01,name:'Chassis'},{at:.35,name:'Cargo pod'},{at:.65,name:'Engines'},{at:1,name:'Complete'}];
const PROJECTS=[{id:'cargo-pad',name:'Cargo Launch Pad',note:'A landing surface for small cargo craft'}];
let activeProject='',placingPad=false,padGhost=null,padGhostOk=false,padGhostN=null,padMesh=null;
const padState={built:false,body:0,x:0,z:0};
const shipState={ingots:0,given:SHIP.cost.map(()=>0),built:false};let shipMesh=null,shipStageShown=-1;
const shipParts=()=>[SHIP.ingots,...SHIP.cost].filter(n=>n).length;
function shipProgress(){
 let sum=shipState.ingots/SHIP.ingots,n=1;
 SHIP.cost.forEach((need,i)=>{if(need){sum+=Math.min(1,(shipState.given[i]||0)/need);n++}});
 return THREE.MathUtils.clamp(sum/n,0,1);
}
const shipComplete=()=>shipState.ingots>=SHIP.ingots-1e-6&&SHIP.cost.every((n,i)=>(shipState.given[i]||0)>=n-1e-6);
// The pad only ever stands on Kestrel, so this is also an implicit body check.
const padNormal=()=>normalAt(padState.x,padState.z);
const nearPad=()=>padState.built&&!flight&&activeRegion===padState.body&&distance(player.n,padNormal())<SHIP.reach;
// Aetherite is in the recipe, so the rig that frees it has to exist first.
const shipUnlocked=()=>padState.built;
function shipStage(){
 const p=shipState.built?1:Math.min(shipProgress(),.999);
 let k=0;for(let i=0;i<SHIP_STAGES.length;i++)if(p>=SHIP_STAGES[i].at)k=i;
 return k;
}
function shipShortfall(){
 const out=[];
 const di=SHIP.ingots-shipState.ingots;if(di>1e-6)out.push(fmt(Math.ceil(di))+' aluminum ingots');
 SHIP.cost.forEach((need,i)=>{const d=need-(shipState.given[i]||0);if(d>1e-6)out.push(fmt(Math.ceil(d))+' '+names[i].toLowerCase())});
 return out;
}
const padAfford=()=>canPayLocal(activeRegion,PAD.cost)&&canPayGood(activeRegion,'ingots',PAD.ingots);
function buildPadMesh(body,x,z,ghost=false){
 const g=new THREE.Group();
 cyl(1.85,2,.22,'#54697a',g,0,.11,0,8);
 cyl(1.6,1.6,.08,'#2f3f4c',g,0,.26,0,8);
 const deck=cyl(1.25,1.25,.06,'#e0953f',g,0,.32,0,8);
 cyl(.78,.78,.04,'#f6d36a',g,0,.36,0,8);
 for(let i=0;i<4;i++){const a=i*Math.PI/2;box(.9,.03,.16,'#f4f1e4',g,Math.cos(a)*1.0,.39,Math.sin(a)*1.0).rotation.y=-a}
 for(const sx of [-1,1])for(const sz of [-1,1]){
  cyl(.1,.14,.62,'#8f9c8a',g,sx*1.45,.5,sz*1.45,6);
  const lamp=mesh(new THREE.SphereGeometry(.13,7,6),sx*sz>0?'#8ef0b0':'#ff9e86',g);
  lamp.position.set(sx*1.45,.88,sz*1.45);lamp.material=mat(sx*sz>0?'#8ef0b0':'#ff9e86',true);
 }
 box(.34,.9,.34,'#d4d7be',g,-1.5,.65,0);
 box(.5,.22,.42,'#5fb8e0',g,-1.5,1.16,0);
 g.position.set(x,height(x,z),z);
 if(ghost)g.traverse(o=>{if(o.isMesh){o.material=o.material.clone();o.material.transparent=true;o.material.opacity=.45}});
 scene.add(g);wrapObject(g);scene.remove(g);
 worlds[body].details.add(g);
 g.userData.deck=deck;
 return g;
}
// The spacecraft is parented to the pad group, so it inherits the pad's surface
// orientation for free. Everything sits ABOVE the deck (deck top is y .36 local)
// and each part is tagged with the stage that reveals it.
function buildShipMesh(){
 const g=new THREE.Group();g.position.y=.36;
 const at=(m,stage)=>{m.userData.stage=stage;return m};
 // 0 - foundation: a cradle of blocks waiting for a hull.
 for(const sx of [-1,1])at(box(.26,.2,1.5,'#5b6b78',g,sx*.62,.1,0),0);
 at(box(1.5,.07,.26,'#8f9c8a',g,0,.2,0),0);
 for(const sz of [-1,1])at(cyl(.05,.05,.5,'#f6d36a',g,0,.25,sz*.78,5),0);
 // 1 - chassis: the hull itself, nose forward along +x.
 at(box(1.86,.42,.92,'#9ad761',g,0,.47,0),1);
 at(box(.52,.3,.86,'#7ebc4a',g,.95,.47,0),1);           // tapered nose block
 at(box(1.9,.08,.98,'#6fa83f',g,0,.69,0),1);            // deck plating
 for(const sz of [-1,1])at(box(1.4,.16,.1,'#4e7a2c',g,-.1,.44,sz*.5),1);   // side rails
 // 2 - cargo pod: the point of the whole ship.
 at(box(.96,.56,.76,'#e0953f',g,-.22,1.01,0),2);
 at(box(1.0,.1,.8,'#f6d36a',g,-.22,1.3,0),2);           // lid
 for(const sx of [-1,1])at(box(.07,.46,.78,'#b06f24',g,-.22+sx*.33,1.01,0),2);  // strapping
 at(box(.3,.3,.02,'#2f3f4c',g,-.22,1.01,.39),2);        // hatch plate
 // 3 - engines: two chunky thrusters and their glow.
 for(const sz of [-1,1]){
  at(cyl(.22,.26,.62,'#8c93a8',g,-1.02,.47,sz*.34,8),3).rotation.z=Math.PI/2;
  const bell=at(cyl(.26,.17,.2,'#5b6b78',g,-1.38,.47,sz*.34,8),3);bell.rotation.z=Math.PI/2;
  const flame=at(mesh(new THREE.SphereGeometry(.14,8,6),'#ffd36a',g),3);
  flame.position.set(-1.5,.47,sz*.34);flame.material=mat('#ffd36a',true);
  at(box(.5,.5,.08,'#7ebc4a',g,-.75,.78,sz*.46),3);     // fins
 }
 // 4 - the finished craft: cockpit, beacon and trim only appear at the end.
 const dome=at(mesh(new THREE.SphereGeometry(.3,10,8),'#5fb8e0',g),4);
 dome.position.set(.72,.82,0);dome.scale.set(1,.8,.92);dome.material=mat('#5fb8e0',true);
 at(cyl(.3,.33,.1,'#d4d7be',g,.72,.68,0,8),4);
 const eye=at(mesh(new THREE.SphereGeometry(.09,8,6),'#1d2b36',g),4);eye.position.set(.95,.84,0);
 const beacon=at(mesh(new THREE.SphereGeometry(.11,8,6),'#ff9e86',g),4);
 beacon.position.set(-.22,1.44,0);beacon.material=mat('#ff9e86',true);
 for(const sz of [-1,1]){const lamp=at(mesh(new THREE.SphereGeometry(.07,7,6),'#8ef0b0',g),4);
  lamp.position.set(.3,.75,sz*.5);lamp.material=mat('#8ef0b0',true)}
 return g;
}
// Reveal exactly the parts the current stage has earned. Newly shown parts grow
// into place through the same buildEffects the rest of the game uses.
function refreshShipMesh(animate=true){
 if(!shipMesh)return;
 const stage=shipStage();
 if(stage===shipStageShown)return;
 const fresh=stage>shipStageShown;
 shipStageShown=stage;
 for(const part of shipMesh.children){
  const want=part.userData.stage<=stage;
  if(want&&!part.visible&&animate&&fresh)buildEffects.push({part,remaining:1.1,total:1.1});
  part.visible=want;
 }
}
function attachShipMesh(){
 if(!padMesh||shipMesh)return;
 shipMesh=buildShipMesh();padMesh.add(shipMesh);
 shipStageShown=-1;refreshShipMesh(false);
}
// How much Sprocket could hand over right now, across every line of the recipe.
function shipDeliverable(){
 const hullBody=activeRegion;   // delivered from the world you are standing on
 let m=Math.max(0,Math.min(spendableGood(hullBody,'ingots',true),SHIP.ingots-shipState.ingots));
 SHIP.cost.forEach((need,i)=>{m+=Math.max(0,Math.min(spendableRaw(hullBody,i,true),need-(shipState.given[i]||0)))});
 return m;
}
function updateShipUI(){
 const show=(nearPad()||(nearBase()&&!shipState.built))&&shipUnlocked();
 $('ship-panel').hidden=!show;
 if(!show)return;
 const p=shipProgress(),done=shipState.built;
 let rows='<div><dt>Stage</dt><dd>'+SHIP_STAGES[shipStage()].name+'</dd></div>'
  +'<div><dt>Aluminum ingots</dt><dd>'+fmt(shipState.ingots)+' / '+fmt(SHIP.ingots)+'</dd></div>';
 SHIP.cost.forEach((need,i)=>{if(need)rows+='<div><dt>'+names[i]+'</dt><dd>'
  +fmt(shipState.given[i]||0)+' / '+fmt(need)+'</dd></div>'});
 if($('ship-rows').innerHTML!==rows)$('ship-rows').innerHTML=rows;
 $('ship-bar').style.width=(p*100).toFixed(1)+'%';
 $('ship-stage').textContent=done?'Assembly complete':Math.round(p*100)+'% assembled \u00b7 still needs '+shipShortfall().join(' + ');
 $('ship-contribute').hidden=done;
 $('ship-note').hidden=!done;
 if(done)$('ship-note').textContent='Cargo Spacecraft Mk I stands ready on the pad. Interplanetary cargo runs are not in the game yet \u2014 they arrive in a later chapter.';
 else{
  const can=shipDeliverable()>1e-6;
  $('ship-contribute').disabled=!can;
  $('ship-contribute-label').textContent=can?'Deliver materials':'Nothing in storage to deliver';
 }
}
function contributeShip(){
 if(shipState.built||!shipUnlocked())return;
 if(!nearPad()&&!nearBase())return;
 const spent=Array(names.length).fill(0);let moved=0;
 // The hull stands on the pad, but its parts - copper, titanium, circuitry,
 // iridium, aetherite - are mined on five different worlds and nothing carries
 // them between worlds. So they are handed over at whichever landing pad you
 // are standing at, out of that world's own stock, and the hull remembers.
 // Partial is the point: take whatever is here rather than demanding it all.
 const hullBody=activeRegion;   // delivered from the world you are standing on
 const gotIngots=drawGood(hullBody,'ingots',SHIP.ingots-shipState.ingots);
 if(gotIngots.total>1e-6){shipState.ingots+=gotIngots.total;moved+=gotIngots.total}
 SHIP.cost.forEach((need,i)=>{
  const got=drawRaw(hullBody,i,need-(shipState.given[i]||0));
  if(got.total>1e-6){shipState.given[i]=(shipState.given[i]||0)+got.total;spent[i]=got.total;moved+=got.total}
 });
 if(moved<=1e-6){toast('Nothing to deliver yet \u00b7 '+shipShortfall().join(' + ')+' still needed');return}
 telemetry.spend('Cargo Spacecraft Mk I',spent,names);
 checkAffordability();
 const atHull=activeRegion===padState.body;
 if(atHull){burst(ground(padNormal(),1.3),'#9ad761',8);refreshShipMesh()}
 sound(520,.16);
 if(shipComplete()&&!shipState.built){
  shipState.built=true;cargoFreeRuns=1;   // its tanks come full
  for(const pad of cargoPads)pad.g.visible=true;
  for(const b of new Set(cargoPads.map(p=>p.body))){rebuildRoutes(b);freeTrappedWorkers(b)}
  if(atHull){
   refreshShipMesh();
   // A real send-off: the whole hull pops in and the pad throws sparks.
   if(shipMesh)for(const part of shipMesh.children)buildEffects.push({part,remaining:1.6,total:1.6});
   for(let i=0;i<3;i++)burst(ground(padNormal(),1+i*.7),i%2?'#f6d36a':'#9ad761',14);
  }
  telemetry.event('cargo spacecraft built','Mk I',true);
  sound(880,.5);toast('Cargo Spacecraft Mk I complete \u00b7 it stands ready on the pad');
 }else{
  toast('Materials delivered \u00b7 '+SHIP_STAGES[shipStage()].name+' \u00b7 '+Math.round(shipProgress()*100)+'%');
 }
 saveGame();updateUI();
}
// Same clearance rules the solar panel uses, at the pad's larger footprint.
function padSpotOk(n,body){
 if(body>=3||!terrainWalkable(n))return false;
 for(const b of blockers){
  const applies=b.field?sameSurface(b.field.region,body):(b.region===undefined||sameSurface(b.region,body));
  if(applies&&distance(n,b.n)<b.r+PAD.r+.3)return false;
 }
 for(const o of obstacles)if(o.bodies.includes(body)&&distance(n,o.n)<o.r+PAD.r+.2)return false;
 for(const d of deposits)if(sameSurface(d.region,body)&&distance(n,d.n)<PAD.r+1.5)return false;
 for(const w of workers)if(sameSurface(w.site?.region??-1,body)&&distance(n,w.n)<PAD.r+1.1)return false;
 const h=surface(n);
 for(let i=0;i<8;i++){
  const m=offsetNormal(n,Math.cos(i*Math.PI/4)*PAD.r,Math.sin(i*Math.PI/4)*PAD.r);
  if(Math.abs(surface(m)-h)>PAD.level)return false;
 }
 return true;
}
function selectProject(id){activeProject=activeProject===id?'':id;sound(380);saveGame();updateUI()}
function startPadPlacement(){
 if(!nearBase()||padState.built||!padAfford())return;
 placingPad=true;basePanel=false;
 toast('Choose a spot for the launch pad · green means it will fit');updateUI();
}
function cancelPadPlacement(){
 placingPad=false;
 if(padGhost){padGhost.removeFromParent();padGhost=null}
 toast('Placement cancelled · nothing spent');updateUI();
}
function placeCargoPad(){
 if(!placingPad||!padGhostOk||!padGhostN||padState.built||!padAfford())return;
 const [x,z]=solarChart(padGhostN);
 // LOCAL: the pad is built on the planet Sprocket is standing on.
 const padPlan=planLocalPurchase(activeRegion,PAD.cost),padIngots=planGoodPurchase(activeRegion,'ingots',PAD.ingots);
 if(!padPlan.ok||!padIngots.ok)return;   // both halves must clear before either is deducted
 commitLocalPurchase(padPlan,'Cargo Launch Pad');commitGoodPurchase(padIngots);
 padState.built=true;padState.body=activeRegion;padState.x=x;padState.z=z;
 cancelPadPlacement();
 padMesh=buildPadMesh(padState.body,x,z);attachShipMesh();
 for(const part of padMesh.children)buildEffects.push({part,remaining:2,total:2});
 clearScatterUnder(normalAt(x,z),PAD.r+.6);
 dropCargoPadOn(padState.body);
 blockers.push({x,z,r:PAD.r,n:normalAt(x,z),region:padState.body});rebuildRoutes(padState.body);freeTrappedWorkers(padState.body);
 sound(300);toast('Cargo Launch Pad built · ready for a ship');saveGame();updateUI();
}
function tickPadPlacement(dt){
 if(!placingPad)return;
 padGhostN=stepNormal(player.n,player.forward,PAD.reach);
 padGhostOk=padSpotOk(padGhostN,activeRegion);
 const [x,z]=solarChart(padGhostN);
 if(!padGhost)padGhost=buildPadMesh(activeRegion,x,z,true);
 else{padGhost.position.set(x,height(x,z),z);padGhost.quaternion.identity();wrapObject(padGhost)}
 padGhost.traverse(o=>{if(o.isMesh)o.material.color.set(padGhostOk?'#8ef0b0':'#f07a7a')});
}
// Required / available / short, counting ingots alongside ship minerals.
function padCostHtml(){
 const rows=[['Aluminum Ingots',ingots,PAD.ingots]];
 for(let i=0;i<PAD.cost.length;i++)if(PAD.cost[i])rows.push([names[i],reachableRaw(i),PAD.cost[i]]);
 let html='<span class="cost-grid cost-head"><span>Material</span><span>Have</span><span>Needed</span><span>Short</span></span>';
 for(const [label,have,need] of rows){
  const short=Math.max(0,Math.ceil(need-have-1e-8));
  html+='<span class="cost-grid"><span>'+label+'</span><span>'+fmt(have)+'</span><span>'+fmt(need)+'</span><span class="'+(short?'cost-short':'cost-met')+'">'+(short?fmt(short):'\u2713 Met')+'</span></span>';
 }
 return html;
}
// Build projects. Implemented ones report their real state; planned ones are
// informational only - add their rules here when those systems land.
const BUILD_PROJECTS=[
 {id:'smelter',name:'Aluminum Smelter',colour:'#e0953f',
  purpose:'Melts raw aluminum into ingots, the processed material construction projects need.',
  where:'Stands beside the workshop on Kestrel. No placement needed.',
  state(){
   if(smelterState.built)return {s:'BUILT',next:'Smelting 10 aluminum into 1 ingot every '+SMELT.seconds+'s. Walk up to it to run a batch.'};
   if(researchRunning())return {s:'RESEARCH REQUIRED',next:'Learn to Smelt is running · '+mmss(researchSecondsLeft())+' left.'};
   if(!researchDone)return researchReady()
    ?{s:'RESEARCH REQUIRED',next:'Start Learn to Smelt in the Workshop at the ship.'}
    :{s:'LOCKED',req:'Mine '+fmt(Math.max(0,SMELT_RESEARCH.need-aluminumLifetime))+' more aluminum to unlock the research.',
      next:'Keep mining aluminum · '+fmt(aluminumLifetime)+' of '+fmt(SMELT_RESEARCH.need)+' lifetime.'};
   if(!canPayLocal(SMELTER_BODY,SMELTER_COST))return {s:'MATERIALS NEEDED',cost:SMELTER_COST,next:'Gather the materials below.'};
   return {s:'AVAILABLE',cost:SMELTER_COST,act:'smelt-build',next:nearBase()?'Build it from here.':'Return to the landing pad to build.'};
  }},
 {id:'solar',name:'Solar Panel',colour:'#5fb8e0',
  purpose:'Powers the smelter. One panel is all it needs — no cables, no upkeep.',
  where:'Placed by hand anywhere level and clear on Kestrel.',
  state(){
   if(solarState.built)return {s:'BUILT',next:'Powering the smelter.'};
   if(solarRunning())return {s:'RESEARCH REQUIRED',next:'Learn Solar Power is running · '+mmss(Math.max(0,Math.ceil((solarEndsAt-Date.now())/1000)))+' left.'};
   if(!solarDone)return researchDone
    ?{s:'RESEARCH REQUIRED',next:'Start Learn Solar Power in the Workshop at the ship.'}
    :{s:'LOCKED',req:'Learn to Smelt first.',next:'Research smelting before solar power.'};
   if(!afford(SOLAR.cost))return {s:'MATERIALS NEEDED',cost:SOLAR.cost,next:'Gather the materials below.'};
   return {s:'AVAILABLE',cost:SOLAR.cost,act:'solar-build',next:nearBase()?'Choose a spot to place it.':'Return to the landing pad to build.'};
  }},
 {id:'cargo-pad',name:'Cargo Launch Pad',colour:'#f6d36a',
  purpose:'A landing surface for the cargo spacecraft that will carry minerals between planets.',
  where:'Placed by hand on level, clear ground on Kestrel.',
  state(){
   if(padState.built)return {s:'BUILT',
    next:shipState.built?'Launch Pad complete \u00b7 Cargo Spacecraft Mk I stands on it.':'Launch Pad complete \u00b7 walk out to it to assemble the Cargo Spacecraft Mk I.',
    built:'Built on '+regions[padState.body].name+'.'};
   if(!padAfford())return {s:'MATERIALS NEEDED',cost:PAD.cost,ingots:PAD.ingots,next:'Gather the materials below.'};
   return {s:'AVAILABLE',cost:PAD.cost,ingots:PAD.ingots,act:'pad-build',next:nearBase()?'Choose a spot to place it.':'Return to the landing pad to build.'};
  }},
 {id:'ship',name:'Cargo Spacecraft Mk I',colour:'#9ad761',
  purpose:'A small robotic ship that will carry minerals off-world from the launch pad.',
  where:'Assembled at the Cargo Launch Pad, not from this panel \u2014 walk up to the pad and deliver its materials there.',
  state(){
   if(shipState.built)return {s:'BUILT',next:'Standing on the pad. Interplanetary cargo runs come in a later chapter.',
    built:'Assembled on '+regions[padState.body].name+'.'};
   if(!padState.built)return {s:'LOCKED',req:'Build the Cargo Launch Pad first.',next:'The spacecraft is assembled at the pad, not from this panel.'};
   if(!aetherFound)return {s:'LOCKED',req:'Find the Aetherite formation on Nyxara.',next:'Its hull needs 10 Aetherite.'};
   if(!aetherTool)return {s:'LOCKED',req:'Manufacture the Aetherite Extraction Tool.',next:'Aetherite cannot be mined without it.'};
   if(shipProgress()>0)return {s:'IN PROGRESS',cost:SHIP.cost,ingots:SHIP.ingots,
    next:SHIP_STAGES[shipStage()].name+' \u00b7 '+Math.round(shipProgress()*100)+'% \u00b7 still needs '+shipShortfall().join(' + ')
     +(nearPad()?'':' \u00b7 deliver at the pad on '+regions[padState.body].name)};
   return {s:'AVAILABLE',cost:SHIP.cost,ingots:SHIP.ingots,
    next:nearPad()?'Deliver materials from the pad \u00b7 the Cargo Spacecraft panel opens when you reach it.'
     :activeRegion===padState.body
      ?'Walk out to the launch pad on '+regions[padState.body].name+' to deliver materials.'
      :'Travel to '+regions[padState.body].name+' and walk out to the launch pad to deliver materials.'};
  }},
 {id:'pilot',name:'Cargo Pilot System',colour:'#8b9fe0',planned:true,
  purpose:'Assign one of your helper bots to fly the cargo spacecraft.'},
 {id:'facilities',name:'Planetary Cargo Facilities',colour:'#baa1f1',planned:true,
  purpose:'Launch and landing facilities on the other planets, so cargo has somewhere to arrive.'},
 {id:'shipping',name:'Interplanetary Shipping',colour:'#ff9e86',planned:true,
  purpose:'Order the exact materials a construction project needs and have them delivered.'},
 {id:'station',name:'Space Station Components',colour:'#8edcd7',planned:true,
  purpose:'Orbital construction, assembled from everything the network can deliver.'},
];
let projectPick='';
function projectState(p){return p.planned?{s:'COMING LATER',next:'Not in the game yet.'}:p.state()}
function costChipsFor(st){
 let h='<span class="chips">';
 if(st.ingots)h+=stockChip('Ingots','Aluminum Ingots','#f6d36a',st.ingots,ingots,'ingot');
 for(let i=0;i<(st.cost||[]).length;i++)if(st.cost[i])
  h+=stockChip(names[i],names[i],colors[i],st.cost[i],reachableRaw(i));
 return h+'</span>';
}
let buildNextKey='';
function updateProjectsUI(){
 if(hudPanel!=='projects')return;
 const rows=BUILD_PROJECTS.map(p=>({p,st:projectState(p)}));
 const open=rows.filter(r=>!r.p.planned&&r.st.s!=='BUILT');
 const planned=rows.filter(r=>r.p.planned);
 const done=rows.filter(r=>!r.p.planned&&r.st.s==='BUILT');

 // NEXT - compact, and only as big as it needs to be.
 //
 // The cards are built once and then written into. The cost chips carry live
 // stock figures, so rewriting the whole block on every change would tear the
 // build button out of the DOM between mousedown and mouseup and no click
 // would ever land - the same way the cargo rows used to.
 let next='';
 if(open.length){
  const key=open.map(({p,st})=>p.id+':'+st.s+':'+(st.act||'')+':'+(st.cost?'c':'')).join('|');
  if(buildNextKey!==key){
   let html='';
   for(const {p,st} of open){
    html+='<div class="bn-card" data-proj="'+p.id+'" style="--m:'+p.colour+'"><span class="bn-top"><span class="bn-dot"></span>'
     +'<span class="bn-name">'+p.name+'</span><span class="proj-status"></span></span>'
     +'<span class="bn-why"></span>'
     +(st.cost?'<span class="chips"></span>':'')
     // The button belongs with the thing it builds and the minerals it costs,
     // not in a strip underneath where it reads as unrelated.
     +(st.act?'<span class="bn-act" data-act="'+st.act+'"></span>':'')
     +'<span class="bn-where">'+p.where+'</span></div>';
   }
   for(const id of ['pad-build','smelt-build','solar-build']){
    const b=$(id);if(b&&b.parentElement!==$('pd-actions'))$('pd-actions').appendChild(b);
   }
   $('build-next').innerHTML=html;buildNextKey=key;
  }
  for(const {p,st} of open){
   const card=$('build-next').querySelector('.bn-card[data-proj="'+p.id+'"]');
   if(!card)continue;
   const status=card.querySelector('.proj-status');
   const cls='proj-status s-'+st.s.replace(/ /g,'-').toLowerCase();
   if(status.className!==cls)status.className=cls;
   if(status.textContent!==st.s)status.textContent=st.s;
   const why=card.querySelector('.bn-why'),wt=st.req||st.next||'';
   if(why.textContent!==wt)why.textContent=wt;
   const chips=card.querySelector('.chips');
   if(chips&&st.cost){
    const ch=costChipsFor(st).replace(/^<span class="chips">/,'').replace(/<\/span>$/,'');
    if(chips.innerHTML!==ch)chips.innerHTML=ch;
   }
  }
  next=null;   // handled above
 }else{
  const built=done.map(r=>r.p.name).join(', ');
  const nextPlanned=planned[0];
  next='<div class="bn-note"><span class="bn-note-done">✓ '+(built||'Nothing')+' complete.</span>'
   +'<span class="bn-note-next">Next milestone: <b>'+(nextPlanned?nextPlanned.p.name:'—')+'</b></span>'
   +'<span class="bn-note-sub">'+(nextPlanned?nextPlanned.p.name+' is planned but not in the game yet. Nothing is locked behind a requirement — it simply has not been built into Scrapfall.':'')+'</span></div>';
 }
 if(next!==null&&buildNextKey!==next){
  for(const id of ['pad-build','smelt-build','solar-build']){
   const b=$(id);if(b&&b.parentElement!==$('pd-actions'))$('pd-actions').appendChild(b);
  }
  $('build-next').innerHTML=next;buildNextKey=next;
 }

 // Buttons follow whichever projects are genuinely actionable, and each one
 // sits inside its own card next to that project's cost chips.
 for(const id of ['pad-build','smelt-build','solar-build']){
  const r=open.find(x=>x.st.act===id),b=$(id);
  if(!b)continue;
  b.hidden=!r;
  if(r){b.disabled=!nearBase();
   costButton(b,r.p.id==='solar'?'Place Solar Panel':r.p.id==='smelter'?'Build Smelter':'Build Launch Pad');}
  // Re-home it only when it is not already where it belongs; moving a button
  // every frame would destroy it between mousedown and mouseup.
  const slot=$('build-next').querySelector('.bn-act[data-act="'+id+'"]');
  const home=slot||$('pd-actions');
  if(b.parentElement!==home)home.appendChild(b);
 }

 // PLANNED - roadmap rows, clearly not buttons.
 let pl='';
 for(const {p} of planned)
  pl+='<div class="bp-row" style="--m:'+p.colour+'"><span class="bp-dot"></span>'
   +'<span class="bp-text"><b>'+p.name+'</b><s>'+p.purpose+'</s></span>'
   +'<span class="proj-status s-coming-later">COMING LATER</span></div>';
 if($('build-planned').innerHTML!==pl)$('build-planned').innerHTML=pl;

 // COMPLETED - one quiet line each.
 let dn='';
 for(const {p,st} of done)
  dn+='<div class="bd-row"><span class="bd-tick">✓</span><span class="bd-name">'+p.name+'</span>'
   +'<span class="bd-where">'+(st.built||'Built')+'</span></div>';
 if(!done.length)dn='<p class="bd-empty">Nothing built yet.</p>';
 if($('build-done').innerHTML!==dn)$('build-done').innerHTML=dn;
}
function hasPower(){return solarState.built}
let smelter=null,smelterGlow=null,smelterDrum=null,smelterN=null,ingots=0;
// A job is batches still owed. The aluminum for all of them is taken from ship
// storage the moment it starts, so an interrupted or reloaded job still owes
// exactly the ingots that were paid for - nothing is lost or made twice.
const smelterState={built:false,remaining:0,output:0,progress:0};
let smeltPick=1;
const smeltMax=()=>Math.max(1,Math.floor(spendableRaw(SMELTER_BODY,0,true)/SMELT.cost));
const smeltBusy=()=>smelterState.remaining>0;
function nearSmelter(){return smelterState.built&&!!smelterN&&!flight&&activeRegion===0&&distance(player.n,smelterN)<2.3}
function researchRunning(){return researchEndsAt>0&&Date.now()<researchEndsAt}
function researchSecondsLeft(){return Math.max(0,Math.ceil((researchEndsAt-Date.now())/1000))}
function researchReady(){return !researchDone&&!researchRunning()&&aluminumLifetime>=SMELT_RESEARCH.need}
function startSmeltResearch(){
 if(!nearBase()||!researchReady())return;
 researchEndsAt=Date.now()+SMELT_RESEARCH.ms;
 sound(420);toast('Researching smelting · five minutes');saveGame();updateUI();
}
function startSolarResearch(){
 if(!nearBase()||!solarReady())return;
 solarEndsAt=Date.now()+SOLAR.ms;
 sound(420);toast('Researching solar power · three minutes');saveGame();updateUI();
}
function tickSolarResearch(){
 if(solarDone||solarEndsAt===0||Date.now()<solarEndsAt)return;
 solarDone=true;solarEndsAt=0;
 sound(560);toast('Solar power learned · build a panel at the workshop');saveGame();updateUI();
}
function tickResearch(){
 if(researchDone||researchEndsAt===0||Date.now()<researchEndsAt)return;
 researchDone=true;researchEndsAt=0;
 sound(560);toast('Smelting learned · build the smelter at the workshop');saveGame();updateUI();
}
// The smelter is only on the planet once it has been paid for.
// A small tilted array on a post, with a lamp that lights while it powers.
function buildPanelMesh(body,x,z,ghost=false){
 const g=new THREE.Group();
 const frame=box(1.5,.12,1.1,'#4c626a',g,0,.06,0);
 cyl(.11,.14,.62,'#8f9c8a',g,0,.4,0,8);
 const array=new THREE.Group();g.add(array);array.position.set(0,.78,0);array.rotation.x=-.42;
 box(1.5,.09,1.05,'#3b4a63',array,0,0,0);
 for(let i=0;i<3;i++)box(.42,.05,.95,'#5fb8e0',array,(i-1)*.47,.07,0);
 box(1.56,.06,.1,'#d8a24a',array,0,.04,.52);
 const lamp=mesh(new THREE.SphereGeometry(.1,7,6),'#d6f58d',g);lamp.position.set(.62,.58,.42);
 lamp.material=mat('#d6f58d',true);
 g.position.set(x,height(x,z),z);
 if(ghost){
  g.traverse(o=>{if(o.isMesh){o.material=o.material.clone();o.material.transparent=true;o.material.opacity=.45}});
 }
 scene.add(g);wrapObject(g);scene.remove(g);
 worlds[body].details.add(g);
 g.userData.lamp=lamp;
 return g;
}
// Somewhere level and clear: no rocks, ore, structures or other obstacles.
function solarSpotOk(n,body){
 if(body>=3||!terrainWalkable(n))return false;
 for(const b of blockers){
  const applies=b.field?sameSurface(b.field.region,body):(b.region===undefined||sameSurface(b.region,body));
  if(applies&&distance(n,b.n)<b.r+SOLAR.r+.3)return false;
 }
 for(const o of obstacles)if(o.bodies.includes(body)&&distance(n,o.n)<o.r+SOLAR.r+.2)return false;
 for(const d of deposits)if(sameSurface(d.region,body)&&distance(n,d.n)<SOLAR.r+1.5)return false;
 for(const w of workers)if(sameSurface(w.site?.region??-1,body)&&distance(n,w.n)<SOLAR.r+1.1)return false;
 if(solarState.built&&distance(n,normalAt(solarState.x,solarState.z))<SOLAR.r*2)return false;
 const h=surface(n);
 for(let i=0;i<8;i++){
  const m=offsetNormal(n,Math.cos(i*Math.PI/4)*SOLAR.r,Math.sin(i*Math.PI/4)*SOLAR.r);
  if(Math.abs(surface(m)-h)>SOLAR.level)return false;
 }
 return true;
}
function startSolarPlacement(){
 if(!nearBase()||!solarDone||solarState.built||!afford(SOLAR.cost))return;
 placingSolar=true;basePanel=false;
 toast('Choose a spot · green means it will fit');updateUI();
}
function cancelSolarPlacement(){
 placingSolar=false;
 if(solarGhost){solarGhost.removeFromParent();solarGhost=null}
 toast('Placement cancelled · nothing spent');updateUI();
}
function placeSolarPanel(){
 if(!placingSolar||!solarGhostOk||!solarGhostN)return;
 // LOCAL: the panel is built on the planet Sprocket is standing on.
 if(!canPayLocal(activeRegion,SOLAR.cost))return;
 const [x,z]=solarChart(solarGhostN);
 payLocal(activeRegion,SOLAR.cost,'Solar Panel');
 solarState.built=true;solarState.body=activeRegion;solarState.x=x;solarState.z=z;
 cancelSolarPlacement();
 solarPanel=buildPanelMesh(solarState.body,x,z);
 for(const part of solarPanel.children)buildEffects.push({part,remaining:2,total:2});
 clearScatterUnder(normalAt(x,z),SOLAR.r+.5);
 blockers.push({x,z,r:SOLAR.r,n:normalAt(x,z),region:solarState.body});
 rebuildRoutes(solarState.body);freeTrappedWorkers(solarState.body);
 sound(300);toast('Solar panel online · the smelter has power');saveGame();updateUI();
}
// chart coordinates of a surface normal, the inverse of normalAt
function solarChart(n){
 const a=Math.acos(THREE.MathUtils.clamp(n.y,-1,1))*18,side=Math.hypot(n.x,n.z);
 if(side<1e-9)return [0,0];
 return [n.x/side*a,n.z/side*a];
}
function tickSolarPlacement(dt){
 if(!placingSolar)return;
 solarGhostN=stepNormal(player.n,player.forward,SOLAR.reach);
 solarGhostOk=solarSpotOk(solarGhostN,activeRegion);
 const [x,z]=solarChart(solarGhostN);
 if(!solarGhost)solarGhost=buildPanelMesh(activeRegion,x,z,true);
 else{solarGhost.position.set(x,height(x,z),z);solarGhost.quaternion.identity();wrapObject(solarGhost)}
 solarGhost.traverse(o=>{if(o.isMesh)o.material.color.set(solarGhostOk?'#8ef0b0':'#f07a7a')});
}
function revealSmelter(){
 if(!smelter||smelterRevealed)return;
 smelterRevealed=true;smelter.visible=true;
 blockers.push({x:SMELTER_AT.x,z:SMELTER_AT.z,r:.8,n:smelterN,region:0});
}
function buildSmelter(){
 // LOCAL: the smelter stands on Ferrix, so Ferrix stock pays for it.
 if(!nearBase()||!researchDone||smelterState.built||!canPayLocal(SMELTER_BODY,SMELTER_COST))return;
 payLocal(SMELTER_BODY,SMELTER_COST,'Aluminum Smelter');
 smelterState.built=true;revealSmelter();
 for(const part of smelter.children)buildEffects.push({part,remaining:2,total:2});
 basePanel=false;assemblyBody=0;
 sound(300);toast('Aluminum Smelter built · beside the workshop');saveGame();updateUI();
}
function smeltClamp(){smeltPick=Math.max(1,Math.min(smeltPick,smeltMax()));return smeltPick}
function adjustSmelt(step){if(smeltBusy())return;smeltPick=Math.max(1,Math.min(smeltPick+step,smeltMax()));updateUI()}
function startSmeltJob(){
 if(!nearSmelter()||smeltBusy()||!hasPower())return;
 const batches=smeltClamp(),need=batches*SMELT.cost;
 const bill=Array(names.length).fill(0);bill[0]=need;
 // LOCAL: drawn from Ferrix stock first, then the legacy pool.
 const jobPlan=planLocalPurchase(SMELTER_BODY,bill);
 if(!jobPlan.ok)return;                               // never start what cannot be paid for
 commitLocalPurchase(jobPlan,'Smelter job');          // the only deduction this job makes
 smelterState.remaining=batches;smelterState.progress=0;
 sound(300);toast('Smelting '+batches+' batch'+(batches===1?'':'es')+' · '+fmt(need)+' '+names[0].toLowerCase());
 saveGame();updateUI();
}
function dismissSmelterHelp(){smelterHelpSeen=true;$('smelter-help').hidden=true;sound(320);saveGame();updateUI()}
function collectIngots(){
 if(!nearSmelter()||smelterState.output<1)return;
 const n=smelterState.output;ingots+=n;smelterState.output=0;
 sound(520);toast('Collected '+n+' Aluminum Ingot'+(n===1?'':'s')+' · '+ingots+' stored');
 saveGame();updateUI();
}
// Sparks are parented to the scene root, so they are only emitted while the
// smelter's own surface is the one on screen. Otherwise burst() offsets them by
// the viewed world's centre and they appear on whatever planet you are standing on.
function smelterOnScreen(){return !flight&&sameSurface(0,watchConstruction?assemblyBody:activeRegion)}
function tickSmelter(dt){
 tickResearch();
 tickSolarResearch();
 if(!smelter||!smelterState.built)return;
 if(smelterState.remaining>0){
  smelterState.progress+=dt;
  while(smelterState.remaining>0&&smelterState.progress>=SMELT.seconds){
   smelterState.progress-=SMELT.seconds;
   smelterState.remaining--;smelterState.output+=SMELT.yield;
   sound(440);
   if(smelterState.remaining===0){smelterState.progress=0;toast('Job finished · '+smelterState.output+' ingot'+(smelterState.output===1?'':'s')+' in the tray')}
   saveGame();
  }
 }
 // Visible operation: the drum turns, the door glows and the chimney sparks.
 const running=smelterState.remaining>0;
 smelterDrum.rotation.y+=dt*(running?3.2:0);
 smelterGlow.material=mat(running?'#ffd36a':'#6d4420',running);
 smelterGlow.scale.setScalar(running?1+Math.sin(time*9)*.2:1);
 if(running&&smelterOnScreen()&&rand()<dt*7)burst(ground(smelterN,1.95),'#ffb347',1);
}
const store=Array(names.length).fill(0),cargo=Array(names.length).fill(0),levels=Array(names.length).fill(0);let capacity=600,drill=1,moduleCount=0,saveClock=0,basePanel=false;
// ---------------------------------------------------------------------------
// PER-PLANET STORAGE - Stage 1: structure and API only.
//
// store[] above is unchanged and stays the GRANDFATHERED LEGACY STOCKPILE: one
// shared, spendable pool holding everything banked before this feature existed.
// Nothing in this block reads, moves, divides or deducts from it. The same goes
// for the `ingots` balance.
//
// planetStores holds a separate stock for each planet, addressed by a stable
// string id rather than a body index, so inserting or reordering regions later
// cannot silently repoint one planet's resources at another planet's pile.
// Raw minerals and manufactured goods sit in two separate arrays, so a future
// local ingot can never be mistaken for local aluminum.
//
// DESIGN: local stock is LOCALLY SPENDABLE. localAfford/localSpend work against
// the planet you are standing on - there is deliberately no rule anywhere in
// here that requires shipping material to Kestrel before it can be used at
// home. localTransfer is the seam cargo flights will later plug into.
//
// Nothing is routed into these stores yet. Mining, unloading, helper income,
// offline earnings, construction spending and manufacturing all still read and
// write store[] exactly as they did before.
// ---------------------------------------------------------------------------
// PERSISTED storage keys. Derived from PLANETS so there is one list, and kept
// exactly as first written - renaming a planet must never move its inventory.
const PLANET_IDS=LIVE_PLANETS.map(p=>p.id);
const PLANET_GOODS=['ingots'];          // manufactured materials, kept apart from raw minerals
const PLANET_STOCK_CAP=1e12;            // sanity ceiling; also rejects corrupt save values
const planetId=body=>PLANET_IDS[body]??null;
const planetBodyOf=id=>PLANET_IDS.indexOf(id);
const planetLabel=body=>PLANETS[body]?PLANETS[body].planet:(regions[body]?.name||'');
const blankPlanetStock=()=>({raw:Array(names.length).fill(0),goods:Array(PLANET_GOODS.length).fill(0)});
const planetStores={};
function resetPlanetStores(){for(const id of PLANET_IDS)planetStores[id]=blankPlanetStock()}
resetPlanetStores();
const planetStock=body=>planetStores[planetId(body)]||null;
const validRawIndex=(p,type)=>Number.isInteger(type)&&type>=0&&type<p.raw.length;

// --- local reads -----------------------------------------------------------
function localRaw(body,type){const p=planetStock(body);return p&&validRawIndex(p,type)?p.raw[type]:0}
function localGood(body,key){const p=planetStock(body),i=PLANET_GOODS.indexOf(key);return p&&i>=0?p.goods[i]:0}
function localRawTotal(body){const p=planetStock(body);return p?p.raw.reduce((a,b)=>a+b,0):0}
function localIsEmpty(body){const p=planetStock(body);return !p||(p.raw.every(n=>n<=0)&&p.goods.every(n=>n<=0))}

// --- local writes ----------------------------------------------------------
// Each returns the amount actually moved, so a caller can never lose track of
// material by assuming a deposit succeeded in full.
function localDeposit(body,type,amount){const p=planetStock(body);
 if(!p||!validRawIndex(p,type)||!Number.isFinite(amount)||amount<=0)return 0;
 const put=Math.min(amount,PLANET_STOCK_CAP-p.raw[type]);if(put<=0)return 0;p.raw[type]+=put;return put}
function localDepositGood(body,key,amount){const p=planetStock(body),i=PLANET_GOODS.indexOf(key);
 if(!p||i<0||!Number.isFinite(amount)||amount<=0)return 0;
 const put=Math.min(amount,PLANET_STOCK_CAP-p.goods[i]);if(put<=0)return 0;p.goods[i]+=put;return put}
function localWithdraw(body,type,amount){const p=planetStock(body);
 if(!p||!validRawIndex(p,type)||!Number.isFinite(amount)||amount<=0)return 0;
 const take=Math.min(amount,p.raw[type]);if(take<=0)return 0;p.raw[type]-=take;return take}
function localWithdrawGood(body,key,amount){const p=planetStock(body),i=PLANET_GOODS.indexOf(key);
 if(!p||i<0||!Number.isFinite(amount)||amount<=0)return 0;
 const take=Math.min(amount,p.goods[i]);if(take<=0)return 0;p.goods[i]-=take;return take}

// --- local availability and spending ---------------------------------------
// Costs use the same names.length-wide array shape every existing recipe uses,
// so a future recipe can be paid for locally with no change to its cost table.
function localAfford(body,cost){const p=planetStock(body);return !!p&&cost.every((n,i)=>!n||p.raw[i]+1e-8>=n)}
function localMissing(body,cost){const p=planetStock(body);return cost.map((n,i)=>Math.max(0,Math.ceil(n-(p?p.raw[i]:0))))}
function localSpend(body,cost){const p=planetStock(body);if(!p||!localAfford(body,cost))return false;
 cost.forEach((n,i)=>{if(n)p.raw[i]=Math.max(0,p.raw[i]-n)});return true}

// --- transfers: the seam cargo flights will use later ----------------------
// Conserves material exactly. Whatever leaves the origin is what arrives, and
// if the destination cannot take it all the remainder goes back where it came
// from rather than vanishing.
function localTransfer(fromBody,toBody,type,amount){
 if(fromBody===toBody||!planetStock(fromBody)||!planetStock(toBody))return 0;
 const took=localWithdraw(fromBody,type,amount);if(!took)return 0;
 const put=localDeposit(toBody,type,took);
 if(put<took)localDeposit(fromBody,type,took-put);
 return put}

// --- grandfathered legacy pool, named explicitly --------------------------
// Thin, read-mostly views over store[]/ingots. New code should go through these
// rather than touching store[] directly, so the two pools never get conflated.
const legacyRaw=type=>store[type]||0;
const legacyRawTotal=()=>store.reduce((a,b)=>a+b,0);
const legacyIngots=()=>ingots;
const legacyAfford=cost=>afford(cost);
const legacyMissing=cost=>missing(cost);
const legacySpend=(cost,label)=>{if(!afford(cost))return false;pay(cost,label);return true};

// Local and legacy are NEVER merged implicitly. A caller that wants to draw the
// legacy pile down has to ask for it by name.
const spendableRaw=(body,type,useLegacy=false)=>localRaw(body,type)+(useLegacy?legacyRaw(type):0);

// --- save / load ----------------------------------------------------------
function serializePlanetStores(){const out={};
 for(const id of PLANET_IDS){const p=planetStores[id];
  // Full precision, matching how store[] is written: a reload must not shave
  // fractions off a planet's stock.
  out[id]={raw:[...p.raw],goods:[...p.goods]}}
 return out}

// Rebuilds planetStores from a save. Always starts from a clean zeroed set, so a
// save written before this feature - or a corrupt one - yields all zeros rather
// than a crash or a wipe. Deliberately repairs instead of throwing: this data is
// new and additive, and rejecting a save over it would put the legacy stockpile
// at risk for no gain. Returns a report the test suite asserts against.
function restorePlanetStores(src){
 resetPlanetStores();
 const report={found:false,planets:0,repaired:0};
 if(!src||typeof src!=='object'||Array.isArray(src))return report;
 report.found=true;
 const clean=v=>Number.isFinite(v)&&v>0?Math.min(v,PLANET_STOCK_CAP):0;
 for(const id of PLANET_IDS){
  const entry=src[id];if(!entry||typeof entry!=='object'||Array.isArray(entry))continue;
  const p=planetStores[id];report.planets++;
  const raw=Array.isArray(entry.raw)?entry.raw:[],goods=Array.isArray(entry.goods)?entry.goods:[];
  for(let i=0;i<p.raw.length;i++){const v=clean(raw[i]);if(raw[i]!==undefined&&v!==raw[i])report.repaired++;p.raw[i]=v}
  for(let i=0;i<p.goods.length;i++){const v=clean(goods[i]);if(goods[i]!==undefined&&v!==goods[i])report.repaired++;p.goods[i]=v}
 }
 return report}

// --- storage menu view ----------------------------------------------------
// A compact section appended to the existing Storage list. The sections above it
// are untouched.
// fmt() rounds to whole units, which turns a real 0.2 into a misleading "0".
// Planet stocks start small, so show a decimal until they pass 10.
const fmtStock=v=>v>0&&v<10?(Math.round(v*10)/10).toFixed(1):fmt(v);
function planetaryStorageHTML(){
 const rows=PLANET_IDS.map((id,body)=>{
  const here=body===activeRegion;
  // Visited planets, plus wherever Sprocket is right now even if the journal
  // has not caught up (an old save, a renamed region).
  if(!regions[body]||(!here&&!visited.has(regions[body].name)))return '';
  const made=localGood(body,'ingots');
  const stock=names.map((n,i)=>[n,i,localRaw(body,i)]).filter(([,,v])=>v>0);
  let html='<div class="planet-head'+(here?' planet-here':'')+'">'
   +'<i style="background:'+regions[body].color+'"></i>'+planetLabel(body)
   +(here?'<em>you are here</em>':'')+'<b>'+fmtStock(localRawTotal(body))+'</b></div>';
  for(const [n,i,v] of stock)
   html+='<div class="planet-row"><i style="background:'+colors[i]+'"></i>'+n+'<b>'+fmtStock(v)+'</b></div>';
  if(made)html+='<div class="planet-row"><i class="ingot"></i>Aluminum Ingots<b>'+fmtStock(made)+'</b></div>';
  if(!stock.length&&!made)html+='<div class="planet-row planet-empty">Nothing stored here yet</div>';
  return html;
 }).filter(Boolean).join('');
 return '<p class="store-section">PLANETARY STORAGE</p>'
  +(rows||'<div class="store-note">No planet surveyed yet.</div>')
  +'<p class="store-note">'+(shippingReady()
   ?(cargoRun
     ?'Cargo run in flight · '+fmt(cargoRun.amount)+' '+names[cargoRun.type].toLowerCase()
       +' from '+planetLabel(cargoRun.from)+' · '+Math.ceil(cargoSecondsLeft())+'s out'
     :'Ship minerals here from anywhere \u00b7 tap a mineral, or use Ship what\u2019s missing on the goal card \u00b7 '
       +'the freighter lands on this world\u2019s cargo pad')
   :'Minerals stay on the planet they were mined on. Build the Cargo Spacecraft to move them between planets.')
  +'</p>'}

// ---------------------------------------------------------------------------
// INTERPLANETARY SHIPPING
//
// Minerals stay on the planet they were dug on, which is the whole point of
// planetary storage - but it strands things. The Cargo Spacecraft Mk I flies a
// load from one planet's store to another: you order it from a landing pad, it
// takes time, and it burns ember to make the trip, so moving goods is a real
// decision rather than a teleport. One ship, so one run at a time.
const CARGO={cap:2000,step:500,seconds:75,fuel:12,fuelPerRun:40};   // fuel index 12 = ember
let cargoFreeRuns=0;
// Shipping is free. Fuel was one more errand between you and a build - refine,
// stock the tanks, wait - and it stopped no one doing anything, it only slowed
// them down. The run limits (one mineral, 2,000 a trip, 75 seconds, one ship)
// are the constraint that matters.
const cargoFuelFor=()=>0;
// How much of each mineral you have asked for, remembered between visits.
const cargoWant={};
function cargoWantFor(type){
 const most=Math.min(CARGO.cap,Math.floor(cargoAvailable(type)/CARGO.step)*CARGO.step)||CARGO.step;
 const want=cargoWant[type]||CARGO.step;
 return Math.max(CARGO.step,Math.min(want,most));
}
function nudgeCargoWant(type,dir){
 const most=Math.min(CARGO.cap,Math.floor(cargoAvailable(type)/CARGO.step)*CARGO.step)||CARGO.step;
 cargoWant[type]=Math.max(CARGO.step,Math.min(cargoWantFor(type)+dir*CARGO.step,most));
 sound(320,.12);updateUI();
}
let cargoRun=null;   // {from, to, type, amount, endsAt}
const shippingReady=()=>shipState.built;
// Every world that has fuel, the departing one and where you stand first.
function fuelOrder(from,to){
 const seen=new Set(),out=[];
 for(const b of [from,to])if(!seen.has(b)){seen.add(b);out.push(b)}
 const rest=[];
 for(let b=0;b<regions.length;b++)if(!seen.has(b))rest.push(b);
 rest.sort((x,y)=>localRaw(y,CARGO.fuel)-localRaw(x,CARGO.fuel));
 return out.concat(rest);
}
// THE FUEL REFINERY.
//
// A freight run used to burn ember, and ember is not mined until the ninth of
// the twelve worlds - so the freighter, which unlocks the moment its pad is
// built, sat useless for eight planets. Fuel is made now rather than found:
// the refinery takes plasma, which Prismara has from the third world on, and
// renders it into fuel cells. Fuel is a processed good like ingots - it travels
// with you and is spent wherever the freighter flies from.
const REFINERY={ingots:12,cost:[0,500,350,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
 plasma:6, per:40};         // six plasma makes one run's worth of fuel
let refinery=false,fuelCells=0;
const refineryAfford=()=>canPayGlobal(REFINERY.cost)&&ingots>=REFINERY.ingots;
function refineryRefusal(){
 if(refinery)return 'Already built';
 if(!nearBase())return 'Return to the pad to build it';
 if(ingots<REFINERY.ingots)return 'Needs '+REFINERY.ingots+' aluminum ingots';
 if(!canPayGlobal(REFINERY.cost))return 'Still needs '+bill(missingGlobal(REFINERY.cost));
 return '';
}
function buildRefinery(){
 if(refineryRefusal())return;
 payGlobal(REFINERY.cost,'Fuel Refinery');
 commitGoodPurchase(planGoodPurchase(activeRegion,'ingots',REFINERY.ingots));
 refinery=true;
 toast('Fuel Refinery built · render plasma into fuel at any pad');
 sound(600,.35);saveGame();updateUI();
}
// Plasma is drawn from wherever it is stored: the refinery is plumbed into the
// network, not into one world's tanks.
const plasmaOnHand=()=>regions.reduce((a,_,b)=>a+localRaw(b,PLASMA),0)+legacyRaw(PLASMA);
function refineFuel(){
 if(!refinery||!nearBase())return;
 if(plasmaOnHand()<REFINERY.plasma){
  toast('Needs '+fmt(REFINERY.plasma)+' plasma · mined on Prismara');sound(220,.2);return;
 }
 const cost=new Array(names.length).fill(0);cost[PLASMA]=REFINERY.plasma;
 if(!payNetwork(cost,activeRegion,'Fuel Refinery'))return;
 fuelCells+=REFINERY.per;
 toast('Refined '+fmt(REFINERY.per)+' fuel · '+fmt(fuelCells)+' in the tanks');
 sound(520,.2);saveGame();updateUI();
}
function cargoFuelOnHand(){return fuelCells}
// Fuel burned over time - freight trips, stoker upkeep. One-off purchases are
// recorded by commitLocalPurchase; this is the running cost, which otherwise
// left no trace at all in the play report.
function recordBurn(label,type,amount){
 if(!(amount>0))return;
 const line=new Array(names.length).fill(0);
 line[type]=amount;
 telemetry.spend(label,line,names);
}
function payCargoFuel(from,to,amount){
 const need=cargoFuelFor(amount||CARGO.step);
 if(need<=0){telemetry.count('cargo_runs');return true}
 if(fuelCells+1e-6<need)return false;
 fuelCells-=need;
 recordBurn('Freight fuel',PLASMA,need/REFINERY.per*REFINERY.plasma);
 telemetry.count('cargo_runs');
 return true;
}
// Every world that holds this mineral, fullest first.
function cargoSources(type,to=activeRegion){
 const out=[];
 for(let b=0;b<regions.length;b++)
  if(b!==to&&localRaw(b,type)>0)out.push(b);
 return out.sort((x,y)=>localRaw(y,type)-localRaw(x,type));
}
const cargoAvailable=(type,to=activeRegion)=>cargoSources(type,to).reduce((a,b)=>a+localRaw(b,type),0);
function cargoRefusal(type){
 if(!shippingReady())return 'Build the Cargo Spacecraft first \u00b7 Build panel';
 if(cargoRun)return 'Freighter is out \u00b7 back in '+Math.max(1,Math.ceil(cargoSecondsLeft()))+'s';
 const srcs=cargoSources(type);
 if(!srcs.length)return 'No '+names[type].toLowerCase()+' stored on any other world';
 const fuel=cargoFuelFor(cargoWantFor(type));
 if(fuel>0&&cargoFuelOnHand(srcs[0],activeRegion)<fuel)
  return refinery?'Needs '+fmt(fuel)+' fuel \u00b7 refine plasma at the pad'
   :'Needs a Fuel Refinery \u00b7 build it in the Workshop';
 return '';
}
function orderCargo(type,want,to=activeRegion,quiet=false){
 if(to===activeRegion){const no=cargoRefusal(type);
  if(no){if(!quiet)toast('Cannot ship '+names[type].toLowerCase()+' · '+no.toLowerCase());return 0}}
 else if(cargoRun||!shippingReady()||!cargoSources(type,to).length)return 0;
 const srcs=cargoSources(type,to);
 const asked=Math.min(CARGO.cap,want||cargoWantFor(type));
 const fuel=cargoFuelFor(asked);
 const wasFree=cargoFreeRuns>0;
 if(!payCargoFuel(srcs[0],activeRegion,asked)){
  if(!quiet)toast('Not enough fuel · this run costs '+fmt(fuel));
  return 0;
 }
 want=Math.min(asked,cargoAvailable(type,to));
 if(want<=0){
  localDeposit(srcs[0],CARGO.fuel,fuel);
  if(!quiet)toast('The fuel for the trip used up what was there \u00b7 mine more, or ask for a smaller load');
  return 0;
 }
 // Lifted the moment it launches, so the same load can never be spent twice
 // while it is in the air. Taken from the fullest worlds first.
 const taken=[];let got=0;
 for(const b of cargoSources(type,to)){
  if(got>=want-1e-6)break;
  const n=localWithdraw(b,type,want-got);
  if(n>0){taken.push([b,n]);got+=n}
 }
 if(got<=0){
  localDeposit(srcs[0],CARGO.fuel,fuel);
  if(!quiet)toast('Nothing could be loaded · '+names[type].toLowerCase()+' ran out before the ship filled');
  return 0;
 }
 const main=taken.sort((a,b)=>b[1]-a[1])[0][0];
 if(wasFree)cargoFreeRuns=Math.max(0,cargoFreeRuns-1);
 cargoRun={from:main,to,type,amount:got,endsAt:Date.now()+CARGO.seconds*1000,
  spread:taken.length>1};
 telemetry.event('cargo run',names[type]+' to '+regions[to].name);
 toast((quiet?'Next run · ':'Requested · ')+fmt(got)+' '+names[type].toLowerCase()+' on its way from '
  +planetLabel(main)+(taken.length>1?' and elsewhere':'')+(to!==activeRegion?' to '+planetLabel(to):''));
 sound(420,.4);saveGame();updateUI();
 return got;
}
// SHIP WHAT'S MISSING. One press at a cargo pad orders everything the current
// goal still lacks on this world, from wherever it is stored; the loads wait in
// a queue and the freighter takes them one run after another by itself. A run
// that cannot go yet - no fuel, freighter out - simply waits; nothing is lost.
let cargoQueue=[];   // [{type, amount, to}]
const cargoInbound=(type,to)=>(cargoRun&&cargoRun.to===to&&cargoRun.type===type?cargoRun.amount:0)
 +cargoQueue.filter(q=>q.to===to&&q.type===type).reduce((a,q)=>a+q.amount,0);
// What could be shipped here right now toward a cost: [{type, amount}] - the part
// this world cannot cover, less anything already on its way, as far as the
// other worlds hold it.
function shipListFor(cost){
 if(!cost||!shippingReady()||isStation(activeRegion))return [];
 const short=missing(cost),out=[];
 for(let i=0;i<short.length;i++){
  const want=Math.min(short[i]-cargoInbound(i,activeRegion),cargoAvailable(i));
  if(want>=1)out.push({type:i,amount:Math.ceil(want)});
 }
 return out;
}
function planCost(){
 const p=livePlans();if(!p.length)return goalInfo?goalInfo.cost:null;
 const sum=Array(names.length).fill(0);for(const e of p)for(let i=0;i<sum.length;i++)sum[i]+=e.owed[i]||0;
 return sum;
}
const goalShipList=()=>shipListFor(planCost());
function shipWhatsMissing(cost){
 const list=shipListFor(cost||planCost());if(!list.length)return;
 for(const q of list){const same=cargoQueue.find(x=>x.type===q.type&&x.to===activeRegion);
  if(same)same.amount+=q.amount;else cargoQueue.push({type:q.type,amount:q.amount,to:activeRegion});}
 const runs=list.reduce((a,q)=>a+Math.ceil(q.amount/CARGO.cap),0);
 toast('Shipping '+list.map(q=>fmt(q.amount)+' '+names[q.type].toLowerCase()).join(' + ')
  +' here \u00b7 '+runs+' run'+(runs>1?'s':''));
 sound(420,.4);tickCargoQueue();saveGame();updateUI();
}
function tickCargoQueue(){
 if(!cargoRun&&!cargoQueue.length)topUpStanding();
 if(cargoRun||!cargoQueue.length||!shippingReady())return;
 cargoQueue=cargoQueue.filter(q=>regions[q.to]);
 // First load some other world can actually supply; the rest wait their turn.
 const k=cargoQueue.findIndex(q=>cargoAvailable(q.type,q.to)>=1);
 if(k<0)return;
 const q=cargoQueue[k];
 const got=orderCargo(q.type,Math.min(q.amount,CARGO.cap),q.to,true);
 if(got>0){q.amount-=got;if(q.amount<1)cargoQueue.splice(cargoQueue.indexOf(q),1);}
}
// What the freighter is doing and what is still waiting, by name: a bare
// "5 runs queued" told nobody what was coming or where to.
function cargoQueueHtml(){
 if(!cargoRun&&!cargoQueue.length)return '';
 const lc=t=>names[t].toLowerCase(),dest=to=>to===activeRegion?'':' → '+planetLabel(to);
 let h='<div class="fq-head">\u{1F680} Freighter</div>';
 if(cargoRun){
  const left=cargoSecondsLeft(),done=1-left/CARGO.seconds;
  h+='<div class="fq-row now"><i class="sw" style="background:'+colors[cargoRun.type]+'"></i><span><b>On the way:</b> '
   +fmt(cargoRun.amount)+' '+lc(cargoRun.type)+' from '+planetLabel(cargoRun.from)+dest(cargoRun.to)+'</span><em>lands in '+Math.ceil(left)+'s</em></div>'
   +'<span class="fq-bar"><i style="width:'+Math.round(Math.min(1,Math.max(0,done))*100)+'%"></i></span>';
 }
 // The queue as the runs it will become: each load splits into 2,000s.
 const runs=[];
 for(const q of cargoQueue){let left=q.amount;
  while(left>=1){const n=Math.min(left,CARGO.cap);runs.push({q,n});left-=n}}
 runs.slice(0,3).forEach((r,k)=>{
  const src=cargoSources(r.q.type,r.q.to)[0];
  h+='<div class="fq-row"><i class="sw" style="background:'+colors[r.q.type]+'"></i><span><b>'+(k||cargoRun?(k?'Then:':'Next:'):'Next:')+'</b> '
   +fmt(r.n)+' '+lc(r.q.type)+(src!==undefined?' from '+planetLabel(src):'')+dest(r.q.to)+(r.q.standing?' <s>standing</s>':'')+'</span>'
   +(src===undefined?'<em>no other world has any yet</em>':'')+'</div>';
 });
 if(runs.length>3)h+='<div class="fq-more">+ '+(runs.length-3)+' more run'+(runs.length-3>1?'s':'')+'</div>';
 if(runs.length)h+='<div class="fq-foot"><span>'+runs.length+' run'+(runs.length>1?'s':'')+' to go \u00b7 about '
  +Math.ceil((runs.length*CARGO.seconds+cargoSecondsLeft())/60)+' min</span><button data-go="unqueue">Cancel the rest</button></div>';
 return h;
}
function cargoSecondsLeft(){return cargoRun?Math.max(0,(cargoRun.endsAt-Date.now())/1000):0}
// Lands the run. Called from the loop and again on load, so a flight that
// finished while the game was shut still arrives rather than being lost.
function landCargo(){
 if(!cargoRun||cargoSecondsLeft()>0)return;
 const run=cargoRun;cargoRun=null;
 localDeposit(run.to,run.type,run.amount);
 recordGain('cargo',names[run.type],run.amount);
 if(run.to===activeRegion){
  toast(fmt(run.amount)+' '+names[run.type].toLowerCase()+' landed from '+planetLabel(run.from));
  sound(560,.35);
  if(!cargoVisit)startCargoVisit(run.to,cargoPadAt(run.to),run.type,run.amount);
  if(cargoVisit&&cargoVisit.phase==='fall'){cargoVisit.phase='sit';cargoVisit.t=0}
  burst(ground(cargoPadAt(run.to),1.6,run.to),colors[run.type],16);
 }
 saveGame();updateUI();
}
const CARGO_SHOW={fall:9,sit:6,rise:4.5};   // seconds of approach, unload, departure
let cargoVisit=null;   // {body,n,g,t,phase,type,amount}
// On the world whose launch pad holds the finished spacecraft, that spacecraft IS
// the freighter: it is away while a run is out, and the delivery is it coming
// home and staying parked - not a second ship landing on top of the first.
const homeFreighter=body=>!!shipMesh&&shipState.built&&padState.built&&padState.body===body;
function startCargoVisit(body,n,type,amount){
 if(cargoVisit)endCargoVisit();
 if(homeFreighter(body)){
  cargoVisit={body,n:n.clone(),g:null,ship:shipMesh,t:0,phase:'fall',type,amount,home:true,
   base:shipMesh.position.y,turn:shipMesh.rotation.y};
  if(body===activeRegion){
   toast('Freighter coming home \u00b7 '+fmt(amount)+' '+names[type].toLowerCase()+' landing at the launch pad');
   sound(240,.5);
  }
  return;
 }
 const g=buildShipMesh();
 g.scale.setScalar(1.7);
 // Every stage of the hull is shown: this is the finished ship, not a build.
 g.traverse(o=>{if(o.isMesh)o.visible=true});
 const holder=new THREE.Group();
 holder.position.copy(ground(n,0,body));
 holder.quaternion.setFromUnitVectors(UP,n);
 holder.add(g);
 worlds[body].details.add(holder);
 cargoVisit={body,n:n.clone(),g:holder,ship:g,t:0,phase:'fall',type,amount};
 if(body===activeRegion){
  toast('Freighter on approach \u00b7 '+fmt(amount)+' '+names[type].toLowerCase()+' landing at the cargo pad');
  sound(240,.5);
 }
}
function endCargoVisit(){
 if(!cargoVisit)return;
 if(cargoVisit.home){
  cargoVisit.ship.position.y=cargoVisit.base;cargoVisit.ship.rotation.y=cargoVisit.turn;
  cargoVisit=null;return;
 }
 cargoVisit.g.removeFromParent();
 cargoVisit.g.traverse(o=>o.geometry?.dispose());
 cargoVisit=null;
}
function tickCargoVisit(dt){
 if(!cargoVisit)return;
 const v=cargoVisit;
 if(v.body!==activeRegion){endCargoVisit();return}
 v.t+=dt;
 const ship=v.ship;
 if(v.phase==='fall'){
  const u=Math.min(1,v.t/CARGO_SHOW.fall);
  // Eases in to a stop rather than thumping down.
  ship.position.y=40*(1-u)*(1-u)+(v.home?v.base:.1);
  ship.rotation.y=(v.home?v.turn:0)+(1-u)*5;
  if(Math.random()<dt*22)burst(ground(v.n,ship.position.y,v.body),'#ffd79a',1);
  if(u>=1){v.phase='sit';v.t=0;
   sound(300,.45);
   burst(ground(v.n,.7,v.body),'#ffd79a',14);}
 }else if(v.phase==='sit'){
  ship.position.y=(v.home?v.base:.1)+Math.sin(v.t*2.2)*.03;
  // The load coming off, flying to the pad.
  if(v.t<2.2&&Math.random()<dt*26)
   burst(ground(offsetNormal(v.n,(Math.random()-.5)*2,(Math.random()-.5)*2),.9,v.body),
    colors[v.type],2,ground(v.n,.4,v.body));
  if(v.t>=CARGO_SHOW.sit){if(v.home){endCargoVisit();return}v.phase='rise';v.t=0;sound(380,.4)}
 }else{
  const u=Math.min(1,v.t/CARGO_SHOW.rise);
  ship.position.y=.1+40*u*u;
  ship.rotation.y=u*4;
  if(Math.random()<dt*16)burst(ground(v.n,ship.position.y*.6,v.body),'#ffd79a',1);
  if(u>=1)endCargoVisit();
 }
}
function tickCargo(dt){
 // Bring the freighter in over the pad for the last seconds of the run, so the
 // arrival is something you watch rather than a line of text.
 if(cargoRun&&!cargoVisit&&cargoRun.to===activeRegion
  &&cargoSecondsLeft()<=CARGO_SHOW.fall&&cargoSecondsLeft()>0)
  startCargoVisit(cargoRun.to,cargoPadAt(cargoRun.to),cargoRun.type,cargoRun.amount);
 if(cargoRun&&cargoSecondsLeft()<=0)landCargo();
 tickCargoQueue();
 tickCargoVisit(dt);
 // The parked spacecraft is out flying while a run is underway.
 if(shipMesh&&shipState.built)shipMesh.visible=!cargoRun||!!cargoVisit?.home;
}
// A cargo pad on every world. The one on Kestrel is the project you build and
// the ship is assembled on it; these are the receiving ends - the place a run
// lands and the place you stand to order one. They are put up with the world
// rather than bought, so no planet is a dead end you cannot ship to.
const cargoPads=[];
const PAD_LEVEL=.55;   // how much the ground may rise and fall under a deck
// How far the ground moves across the footprint a pad would occupy.
function padTilt(body,n){
 const h0=surfaceFor(n,body);let worst=0;
 for(let i=0;i<8;i++){
  const q=offsetNormal(n,Math.cos(i*Math.PI/4)*2.4,Math.sin(i*Math.PI/4)*2.4);
  worst=Math.max(worst,Math.abs(surfaceFor(q,body)-h0));
 }
 return worst;
}
// Gravel is deliberately walkable and never becomes an obstacle, so a pad can
// be sited straight on top of it and the stones stand up through the deck.
// Anything built on the ground clears the loose rock under it.
function clearScatterUnder(n,radius){
 for(const r of scatter){
  if(!r.m||!r.m.visible)continue;
  if(distance(normalAt(r.x,r.z),n)<radius+r.r)r.m.visible=false;
 }
}
function placeCargoPads(){
 for(let body=0;body<regions.length;body++){
  if(isStation(body))continue;   // the station is not a planet: nothing ships to it
  // Kestrel's own pad is the built project; it does not get a second one.
  if(padState.built&&padState.body===body)continue;
  // Beside the landing, clear of the apron Sprocket arrives on.
  let spot=null,best=-1;
  for(const [level,reach] of [[PAD_LEVEL,[7,8,9,10,11]],[PAD_LEVEL*1.6,[7,9,11,13,15]],
                              [PAD_LEVEL*2.6,[8,11,14,17,20]],[99,[8,12,16,20]]]){
   for(let a=0;a<16;a++)for(const away of reach){
    const ang=a*Math.PI/8;
    const n=offsetNormal(regions[body].landing,Math.cos(ang)*away,Math.sin(ang)*away);
    if(!canStand(n,body))continue;
    if(isFrozenBody(body)&&!ignaraDry(n))continue;
    if(deposits.some(d=>d.region===body&&distance(d.n,n)<5))continue;
    const tilt=padTilt(body,n);
    if(tilt>level)continue;
    let open=0;
    for(let i=0;i<8;i++){
     const q=offsetNormal(n,Math.cos(i*Math.PI/4)*3.2,Math.sin(i*Math.PI/4)*3.2);
     if(canStand(q,body))open++;
    }
    // Flattest wins; room settles it between equally level spots.
    const score=open-tilt*6;
    if(score>best){best=score;spot=n}
   }
   if(spot)break;
  }
  if(!spot)spot=offsetNormal(regions[body].landing,8,0);
  clearScatterUnder(spot,2.6);
  const g=buildPadMesh(body,0,0);
  g.position.copy(ground(spot,0,body));
  g.quaternion.setFromUnitVectors(UP,spot);
  const tilt=padTilt(body,spot);
  if(tilt>.25){
   const skirt=cyl(1.9,2.05,tilt*2.1,'#44566a',g,0,-tilt*1.05,0,8);
   skirt.renderOrder=-1;
  }
  worlds[body].details.add(g);
  blockers.push({n:spot.clone(),r:2.2,region:body,pad:true});
  // Sited now so every world's pad is in a settled, sensible place, but kept
  // out of sight until there is a freighter to call down onto it. Before that
  // it is a structure in the opening hour that does nothing and explains
  // nothing.
  g.visible=shippingReady();
  cargoPads.push({body,n:spot.clone(),g});
 }
}
// Where a run lands on a given world: its cargo pad if it has one, else the
// built launch pad.
const atCargoPad=()=>!flight&&(nearBase()
 ||cargoPads.some(p=>p.body===activeRegion&&distance(player.n,p.n)<4.6));
const besideCargoPad=()=>!flight&&(cargoPads.some(p=>p.body===activeRegion&&distance(player.n,p.n)<5.2)||(padState.built&&padState.body===activeRegion&&distance(player.n,normalAt(padState.x,padState.z))<5.2));
let cargoPanel=false;
function openCargoPanel(){cargoPanel=true;sound(380);updateUI()}
function closeCargoPanel(){cargoPanel=false;sound(300);updateUI()}
// What could be sent for, grouped by the planet it would come from.
// The manifest is built ONCE and then updated in place. Writing fresh HTML on
// every tick destroyed the buttons between mousedown and mouseup - the stock
// figures move constantly while helpers are mining, so the rows were being
// rebuilt about six times a second and no click could ever land on one.
let cargoRowsKey='';
function cargoRowSkeleton(i){
 return '<div class="cargo-row" data-type="'+i+'">'
  +'<i style="background:'+colors[i]+'"></i>'
  +'<span class="cargo-name">'+names[i]+'<em></em></span>'
  +'<span class="cargo-step">'
   +'<button class="cargo-less" data-type="'+i+'">−</button>'
   +'<b></b>'
   +'<button class="cargo-more" data-type="'+i+'">+</button>'
  +'</span>'
  +'<button class="ship-here" data-type="'+i+'"></button></div>';
}
function renderCargoRows(){
 const host=$('cargo-rows');
 // Ordered by mineral, not by how much there is - otherwise rows swap places
 // under your finger as the helpers work.
 const show=[];
 for(let i=0;i<names.length;i++)if(cargoAvailable(i)>=1)show.push(i);
 const key=show.join(',');
 if(!show.length){
  if(cargoRowsKey!=='none'){host.innerHTML='<div class="store-note">Nothing is stored on any other planet yet.</div>';cargoRowsKey='none'}
  return;
 }
 if(key!==cargoRowsKey){host.innerHTML=show.map(cargoRowSkeleton).join('');cargoRowsKey=key}
 for(const i of show){
  const row=host.querySelector('.cargo-row[data-type="'+i+'"]');
  if(!row)continue;
  const v=cargoAvailable(i),want=cargoWantFor(i),why=cargoRefusal(i);
  const most=Math.min(CARGO.cap,Math.floor(v/CARGO.step)*CARGO.step)||CARGO.step;
  const where=cargoSources(i);
  const from=where.length?planetLabel(where[0])+(where.length>1?' +'+(where.length-1)+' more':''):'';
  const sub=from+' · '+fmtStock(v);
  const em=row.querySelector('em');if(em.textContent!==sub)em.textContent=sub;
  const amt=row.querySelector('.cargo-step b');
  const txt=fmt(want);if(amt.textContent!==txt)amt.textContent=txt;
  const less=row.querySelector('.cargo-less'),more=row.querySelector('.cargo-more'),send=row.querySelector('.ship-here');
  less.disabled=want<=CARGO.step;
  more.disabled=want>=most;
  send.disabled=!!why;
  const label=why||(cargoFuelFor(want)>0?'Send · '+fmt(cargoFuelFor(want))+' fuel':'Send · first run free');
  if(send.textContent!==label)send.textContent=label;
 }
}

function updateCargoUI(){
 const prompt=$('cargo-prompt'),panel=$('cargo-panel');
 // The offer: beside a pad, standing still, with a ship to call on.
 const ready=shippingReady();
 for(const pad of cargoPads)if(pad.g.visible!==ready)pad.g.visible=ready;
 const inbound=cargoRun&&cargoRun.to===activeRegion;
 // Ordering is done from the ship buttons, anywhere; the pad only says what is landing.
 const offer=shippingReady()&&!watchConstruction&&!basePanel&&inbound;
 prompt.hidden=!offer||cargoPanel;
 if(offer&&!cargoPanel)
  $('cargo-prompt-label').innerHTML=inbound
   ? 'Shipping · '+fmt(cargoRun.amount)+' '+names[cargoRun.type].toLowerCase()
     +'<br>arriving in '+Math.ceil(cargoSecondsLeft())+'s'
   : 'Cargo pad · order a shipment';
 prompt.dataset.state=inbound?'inbound':'offer';
 panel.hidden=!cargoPanel;
 if(cargoPanel){
  const note=cargoRun
   ? 'In flight · '+fmt(cargoRun.amount)+' '+names[cargoRun.type].toLowerCase()+' from '
     +planetLabel(cargoRun.from)+' · '+Math.ceil(cargoSecondsLeft())+'s out'
   : 'Ask for what you need and the ship fetches it from wherever it is \u00b7 in steps of '
     +fmt(CARGO.step)+' up to '+fmt(CARGO.cap)+', here in '+CARGO.seconds+'s. Every trip costs '
     +fmt(CARGO.fuelPerRun)+' ember, however much it carries.';
  if($('cargo-note').textContent!==note)$('cargo-note').textContent=note;
  renderCargoRows();
 }
}
// The pads are sited before a save is read, so the world you built your launch
// pad on gets one too and ends up with two. Kestrel's own pad is that world's
// cargo pad, so the spare is taken away again once we know where it stands.
function dropCargoPadOn(body){
 for(let i=cargoPads.length-1;i>=0;i--){
  const pad=cargoPads[i];
  if(pad.body!==body)continue;
  pad.g.removeFromParent();
  pad.g.traverse(o=>o.geometry?.dispose());
  for(let k=blockers.length-1;k>=0;k--){
   const b=blockers[k];
   if(b.pad&&b.region===body&&b.n&&distance(b.n,pad.n)<.01)blockers.splice(k,1);
  }
  cargoPads.splice(i,1);
 }
}
function cargoPadAt(body){
 const p=cargoPads.find(p=>p.body===body);
 return p?p.n:(padState.built&&padState.body===body?normalAt(padState.x,padState.z):regions[body].landing);
}

// ---------------------------------------------------------------------------
// STAGE 2 - LOCAL SPENDING TRANSACTION LAYER
//
// A purchase is planned first and committed second. planLocalPurchase() works
// out what each source would pay without mutating anything; commitLocalPurchase()
// applies that plan exactly once. The plan IS the reservation, which is how a
// multi-part purchase (the launch pad spends minerals AND ingots) can be checked
// in full before any of it is deducted.
//
// SOURCE ORDER: the planet you are standing on first, the grandfathered legacy
// stockpile second, for the shortfall only. The two are tracked in separate
// columns of the plan and are never merged into one number.
//
// Right now every planet stock is zero, because mineral income is not routed
// into local storage until Stage 3. So every plan resolves to 100% legacy and
// behaviour is identical to before. When Stage 3 lands, local stock starts
// covering these costs on its own with no further change to any call site.
//
// Each purchase path below is classified as LOCAL (a structure or job that
// belongs to one planet) or GLOBAL (progression that travels with Sprocket or
// applies to the whole helper network). Global paths deliberately keep using
// pay()/afford() against the shared pool - see PURCHASE_PATHS.
// ---------------------------------------------------------------------------
const SMELTER_BODY=0;   // the smelter is built on Ferrix; nearSmelter() gates on activeRegion===0

// Classification of every purchase in the game. The test suite asserts this
// matches the call sites, so a new purchase cannot be added without choosing.
const PURCHASE_PATHS={
 local:['cargo-launch-pad','solar-panel','aluminum-smelter','smelter-job','field-connection','helper-bot','cargo-spacecraft'],
 global:['drill-mark','ship-module','helper-upgrade','helper-motors','offline-efficiency','aetherite-tool','reinforced-drill-tip']
};

// --- planning --------------------------------------------------------------
// Returns a plan: {ok, body, fromLocal[], fromLegacy[], missing[], ...}.
// Mutates nothing. allowLegacy:false plans a strictly local purchase.
function planLocalPurchase(body,cost,opts={}){
 const allowLegacy=opts.allowLegacy!==false,p=planetStock(body),n=names.length;
 const fromLocal=Array(n).fill(0),fromLegacy=Array(n).fill(0),short=Array(n).fill(0);
 let ok=true;
 for(let i=0;i<n;i++){
  let need=cost[i]||0;if(need<=0)continue;
  const takeLocal=Math.min(need,p?p.raw[i]:0);
  if(takeLocal>0){fromLocal[i]=takeLocal;need-=takeLocal}
  if(need>1e-8&&allowLegacy){
   const takeLegacy=Math.min(need,store[i]||0);
   if(takeLegacy>0){fromLegacy[i]=takeLegacy;need-=takeLegacy}
  }
  if(need>1e-8){short[i]=Math.ceil(need);ok=false}
 }
 return {kind:'raw',body,cost:Array.from({length:n},(_,i)=>cost[i]||0),fromLocal,fromLegacy,missing:short,ok,allowLegacy,committed:false,
  localTotal:fromLocal.reduce((a,b)=>a+b,0),legacyTotal:fromLegacy.reduce((a,b)=>a+b,0)};
}

// Manufactured goods (ingots today). The legacy counterpart of 'ingots' is the
// shared `ingots` balance; a future good has no legacy pile and is local-only.
function planGoodPurchase(body,key,amount,opts={}){
 const allowLegacy=opts.allowLegacy!==false;
 const want=Number.isFinite(amount)&&amount>0?amount:0;
 const fromLocal=Math.min(want,localGood(body,key));
 let need=want-fromLocal;
 const fromLegacy=(allowLegacy&&key==='ingots')?Math.min(need,ingots):0;
 need-=fromLegacy;
 return {kind:'good',body,key,amount:want,fromLocal,fromLegacy,missing:Math.max(0,Math.ceil(need-1e-8)),
  ok:need<=1e-8,allowLegacy,committed:false};
}

// --- committing ------------------------------------------------------------
// Deducts exactly once. A plan that has already been committed is refused, so a
// double-click or a retried call cannot double-deduct. Always spends from
// plan.body - never from activeRegion - so a purchase can never reach into an
// unrelated planet's inventory.
function commitLocalPurchase(plan,label){
 if(!plan||plan.kind!=='raw'||!plan.ok||plan.committed)return false;
 plan.committed=true;
 const total=plan.fromLocal.map((n,i)=>n+plan.fromLegacy[i]);
 checkAffordability();
 telemetry.spend(label,total,names);
 for(let i=0;i<total.length;i++){
  if(!plan.fromWorlds&&plan.fromLocal[i]>0)localWithdraw(plan.body,i,plan.fromLocal[i]);
  if(plan.fromLegacy[i]>0)store[i]-=plan.fromLegacy[i];
 }
 if(plan.fromWorlds)for(const {body,amounts} of plan.fromWorlds)
  for(let i=0;i<amounts.length;i++)if(amounts[i]>0)localWithdraw(body,i,amounts[i]);
 return true;
}
function commitGoodPurchase(plan){
 if(!plan||plan.kind!=='good'||!plan.ok||plan.committed)return false;
 plan.committed=true;
 if(plan.fromLocal>0)localWithdrawGood(plan.body,plan.key,plan.fromLocal);
 if(plan.fromLegacy>0)ingots-=plan.fromLegacy;
 return true;
}

// --- one-shot helpers ------------------------------------------------------
// Returns the committed plan, or null when it could not be afforded.
function payLocal(body,cost,label,opts){
 const plan=planLocalPurchase(body,cost,opts);
 if(!plan.ok)return null;
 commitLocalPurchase(plan,label);return plan;
}
const canPayLocal=(body,cost,opts)=>planLocalPurchase(body,cost,opts).ok;
const missingLocal=(body,cost,opts)=>planLocalPurchase(body,cost,opts).missing;
const canPayGood=(body,key,amount,opts)=>planGoodPurchase(body,key,amount,opts).ok;
// Combined view for UI readouts: what a purchase on `body` can actually reach.
const spendableGood=(body,key,useLegacy=false)=>localGood(body,key)+(useLegacy&&key==='ingots'?ingots:0);

// --- partial contributions -------------------------------------------------
// For the spacecraft, which accepts whatever is available rather than demanding
// the whole cost at once. Draws immediately and reports the split.
function drawRaw(body,type,amount,opts={}){
 const allowLegacy=opts.allowLegacy!==false;
 let want=Number.isFinite(amount)&&amount>0?amount:0,local=0,legacy=0;
 if(want>1e-8){local=localWithdraw(body,type,want);want-=local}
 if(want>1e-8&&allowLegacy){const take=Math.min(want,store[type]||0);if(take>0){store[type]-=take;legacy=take;want-=take}}
 return {local,legacy,total:local+legacy};
}
function drawGood(body,key,amount,opts={}){
 const allowLegacy=opts.allowLegacy!==false;
 let want=Number.isFinite(amount)&&amount>0?amount:0,local=0,legacy=0;
 if(want>1e-8){local=localWithdrawGood(body,key,want);want-=local}
 if(want>1e-8&&allowLegacy&&key==='ingots'){const take=Math.min(want,ingots);if(take>0){ingots-=take;legacy=take;want-=take}}
 return {local,legacy,total:local+legacy};
}

// --- global progression ----------------------------------------------------
// Sprocket carries these between planets: the drill, ship modules, helper
// upgrades, motors, offline efficiency and his tools.
//
// They spend the LEGACY stockpile first, which is exactly how they behaved
// before planetary storage, and only then fall back to the stock on the planet
// he is standing on. That fallback matters: from Stage 3 on, all new income is
// local and the legacy pile only shrinks, so legacy-only global upgrades would
// quietly become unbuyable forever. The order is the mirror of a local project,
// which spends its own planet first and treats legacy as the fallback.
function planGlobalPurchase(cost,body=activeRegion){
 const n=names.length;
 const fromLocal=Array(n).fill(0),fromLegacy=Array(n).fill(0),short=Array(n).fill(0);
 let ok=true;
 for(let i=0;i<n;i++){
  let need=cost[i]||0;if(need<=0)continue;
  const takeLegacy=Math.min(need,store[i]||0);
  if(takeLegacy>0){fromLegacy[i]=takeLegacy;need-=takeLegacy}
  if(need>1e-8){const takeLocal=Math.min(need,localRaw(body,i));if(takeLocal>0){fromLocal[i]=takeLocal;need-=takeLocal}}
  if(need>1e-8){short[i]=Math.ceil(need);ok=false}
 }
 return {kind:'raw',scope:'global',body,cost:Array.from({length:n},(_,i)=>cost[i]||0),fromLocal,fromLegacy,missing:short,ok,committed:false,
  localTotal:fromLocal.reduce((a,b)=>a+b,0),legacyTotal:fromLegacy.reduce((a,b)=>a+b,0)};
}
function payGlobal(cost,label){const plan=planGlobalPurchase(cost);if(!plan.ok)return null;commitLocalPurchase(plan,label);return plan}
const canPayGlobal=(cost,body)=>planGlobalPurchase(cost,body).ok;
const missingGlobal=(cost,body)=>planGlobalPurchase(cost,body).missing;

// What any purchase made right here can reach, whichever order it spends in.
// Used by cost grids and resource readouts so the numbers match the buttons.
const reachableRaw=(type,body=activeRegion)=>localRaw(body,type)+legacyRaw(type);
const reachableGood=(key,body=activeRegion)=>spendableGood(body,key,true);


// Frontier helper bases follow the 2D 340-per-world anchor and local/shipped split;
// Kestrel prices and the existing 3D purchase growth/output multipliers stay unchanged.
// Obsidian is off the curve: it is scooped from a quenched pool, not ground
// out of a seam, and its pool cycle - 45 units, then cooling and 90s of regen -
// is what paces it. See botPour and the lava branch in the helper loop.
const botCosts=[[8,0,0,0,0,0,0],[94,19,0,0,0,0,0],[0,221,44,0,0,0,0],[0,0,519,104,0,0,0],[0,0,0,1220,244,0,0],[0,0,0,0,2867,573,0],[0,0,0,0,0,6737,1347],[0, 0, 0, 0, 0, 0, 80, 83, 0, 0, 0, 0, 0, 0, 0, 0],[0, 0, 0, 0, 0, 0, 0, 966, 194, 0, 0, 0, 0, 0, 0, 0],[0, 0, 0, 0, 0, 0, 0, 0, 2269, 454, 0, 0, 0, 0, 0, 0],[0, 0, 0, 0, 0, 0, 0, 0, 0, 159, 165, 0, 0, 0, 0, 0],[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1931, 387, 0, 0, 0, 0],[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4538, 908, 0, 0, 0],[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 238, 247, 0, 0],[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2897, 580, 0],[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6807, 1362],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]],rates=[0.32,0.304,0.2888,0.2744,0.2606,0.2476,0.2352,0.2235,0.2123,0.2017,0.1916,0.72,0.1729,0.1643,0.1561,0.1483,0.004],digTimes=Array(names.length).fill(.9),yields=Array(names.length).fill(5);digTimes[AETHERITE]=1.8;yields[AETHERITE]=2;
const drillCosts=[null,[400,0,0,0,0,0,0],[1100,380,0,0,0,0,0],[2400,950,520,0,0,0,0],[0,0,1600,1000,0,0,0],[0,0,0,2900,1400,0,0],[0,0,0,0,4200,2100,0],[0,0,0,0,0,2000,1100,0,0,0],[0,0,0,0,0,0,1600,2600,1400,0],[0,0,0,0,0,0,0,3600,2400,1800,0],[0,0,0,0,0,0,0,0,0,2600,3200,2000,0],[0,0,0,0,0,0,0,0,0,0,4200,3000,2200],[0,0,0,0,0,0,0,0,0,0,0,3800,3000,1600]];
const DRILL_MAX=drillCosts.length;   // the highest Mark the ladder can reach
const modules=[['Landing Struts',[900,420,0,0,0,0,0],'Unlock travel to Avarra'],['Cargo Hold',[1900,0,780,0,0,0,0],'Double your pack to 1,200'],['Fusion Core',[0,0,0,1300,900,0,0],'Unlock travel to Prismara'],['Nav Computer',[0,0,1800,0,2700,600,0],'+25% helper output'],['Survey Scanner',[0,0,0,2700,0,2100,0],'Locate buried supply caches'],['Hull Plating',[9000,0,0,6000,0,3600,0],'+50% pack capacity and hand yield'],['Warp Drive',[0,0,0,0,0,2700,4200],'Unlock travel to Vesper']];
const nodeCurve=[1,.5,.25,.15,.1,.07,.05,.03,.02],SAVE_KEY='scrapfall-kestrel-chapter-v1';
const telemetry=createTelemetry(()=>Date.now());let telemetryPoll=0,wasPackFull=false;
function telemetryState(){return {build:'kestrel-meteors-1',region:regions[activeRegion].name,drill,moduleCount,helperLevels:[...levels],helperRates:names.map((mineral,i)=>({mineral,perSecond:rate(i),connectionMultiplier:bonus(i)})),helperLoad:50,fieldRegrowthSeconds:45,store:[...store],cargo:[...cargo],helpers:workers.map(w=>({mineral:names[w.type],field:deposits.indexOf(w.site),load:w.accrued})),fields:deposits.map((d,id)=>({id,region:regions[d.region].name,mineral:names[d.type],seen:d.seen,worked:d.worked,connected:!!d.connected,remaining:d.remaining}))}}
function checkAffordability(){if(!telemetry.data)return;let check=(key,c)=>{if(c&&afford(c))telemetry.event('affordable',key,true)};check('Drill Mark '+(drill+1),drillCosts[drill]);if(modules[moduleCount])check(modules[moduleCount][0],modules[moduleCount][1]);for(let t=0;t<names.length;t++){let count=workers.filter(w=>w.type===t).length;if(botMineable(t)&&unlocked(t)&&count<5&&workers.length<18+moduleCount*6&&chooseBotSite(t))check(names[t]+' helper '+(count+1),costOfBot(t));if(count&&levels[t]<5)check(names[t]+' helper upgrade '+(levels[t]+1),botCosts[t].map(n=>Math.ceil(n*15*Math.pow(7,levels[t]))))}for(let [id,d] of deposits.entries())if(d.seen&&!d.connected&&unlocked(d.type))check('Field '+id+' connection',nodeCost(d))}
$('export-report').onclick=()=>{saveGame();try{let blob=new Blob([JSON.stringify(telemetry.report(telemetryState()),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='scrapfall-play-report-'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);toast('Play report exported')}catch{toast('Could not export report on this browser')}};
$('new-game').onclick=()=>{if(!confirm('Start a new game? This clears your current progress and telemetry. Export your play report first if you want to keep it. Your control settings stay saved.'))return;try{localStorage.removeItem(SAVE_KEY);saveBlocked=true;location.reload()}catch{toast('Could not start a new game; your progress has not been reset')}};
let pausedDeposit=null,stillTime=0;
let mining=false,mineProgress=0,target=null,time=0,last=performance.now(),muted=true,audio=null,unloadClock=0,vel=new THREE.Vector2(),keys={},stick=new THREE.Vector2(),yaw=.25,targetYaw=.25,zoom=36,targetZoom=36,planetView=false,viewBlend=0;const particles=[];let toastUntil=0,discoveryUntil=0,currentRegion=regions[0].name,uiClock=0;const visited=new Set([regions[0].name]);
// Gains all pass through here, so the lifetime tally cannot drift from reality.
function recordGain(kind,name,amount){if(name===names[0])aluminumLifetime+=amount;telemetry.source(kind,name,amount)}
const fmt=n=>Math.floor(n).toLocaleString(),bill=c=>c.map((n,i)=>n?fmt(n)+' '+names[i].toLowerCase():'').filter(Boolean).join(' + '),afford=c=>c.every((n,i)=>reachableRaw(i)+1e-8>=n),pay=(c,label)=>{checkAffordability();telemetry.spend(label,c,names);c.forEach((n,i)=>store[i]-=n)};
const botMineable=t=>t<AETHERITE;
function unlocked(t){return drill>=drillMarks[t]&&(t<7||moduleCount>=7)&&(t<3||moduleCount>=1)&&(t<5||moduleCount>=3)}
function lockReason(t){return drill<drillMarks[t]?'Needs drill Mark '+drillMarks[t]+' \u00b7 build it in the Workshop':t>=7&&moduleCount<7?'Needs the Warp Drive \u00b7 build it in the Workshop':t>=5&&moduleCount<3?'Needs the Fusion Core \u00b7 build it in the Workshop':t>=3&&moduleCount<1?'Needs Landing Struts \u00b7 build them in the Workshop':''}
function costOfBot(t){let count=workers.filter(b=>b.type===t).length+(buildTime>0&&pendingType===t?1:0);return botCosts[t].map(n=>Math.ceil((t===0&&n?200:Math.ceil(n*.65))*Math.pow(1.25,count)))}
function bonus(t){let n=deposits.filter(d=>d.type===t&&d.connected).length;return 1+Array.from({length:n},(_,i)=>nodeCurve[i]??.01).reduce((a,b)=>a+b,0)}
// Offline pay is an estimate of what the fleet could sustainably have mined while
// the tab was shut, not what its raw rate suggests. Fields only regrow so fast and
// helpers lose time walking, so output saturates: measured in-game, a fleet tops
// out near half of what its fields regenerate, and this curve tracks those numbers
// to within about 10% across one to five helpers at levels 0-5.
const OFFLINE_STEPS=[[0,4000,500,0,0,0,0],[0,9000,1500,0,0,0,0],[0,18000,3000,0,0,0,0],[0,30000,5000,1000,0,0,0]];
let offlineLevel=0;
const offlinePct=()=>(offlineLevel+1)*10;
// A torch burns for 75 seconds; nothing keeps one alight while the game is
// closed. So a field that is iced over earns nothing offline - otherwise
// shutting the tab would be a way to mine through solid ice for free.
function fieldCeiling(type,where){let c=0;for(const d of deposits)if(d.type===type&&where.has(d.region)&&!iceBlocked(d))c+=d.total/(d.regrowth||45);return c}
// Units per second a fleet of this mineral could actually keep up, long term.
function sustainableRate(type,crew){
 if(!crew.length)return 0;
 const where=new Set(crew.map(w=>w.site.region)),cap=fieldCeiling(type,where)*.5;
 const nominal=rate(type)*crew.length;
 return cap>0&&nominal>0?cap*nominal/(nominal+cap):0;
}
function offlineCapSeconds(){return (2+(moduleCount>=2?4:0)+(moduleCount>=6?6:0))*3600}
function offlineEarnings(seconds,pct=offlinePct()){
 const out=[];
 for(let t=0;t<names.length;t++){
  const crew=workers.filter(w=>w.type===t);
  const gain=sustainableRate(t,crew)*seconds*(pct/100);
  if(gain>0)out.push([t,gain]);
 }
 return out;
}
// Same earnings, attributed to the planet that produced them: [[body,type,gain],...].
//
// The total for a mineral is still sustainableRate() over the WHOLE crew, exactly
// as above, and that one total is then shared out between planets. This matters:
// sustainableRate blends crew output against the deposit regeneration ceiling with
// cap*nominal/(nominal+cap), which is the parallel-sum. That function is
// superadditive, so running it once per planet and adding the results would
// quietly pay out LESS than the old code, while the ceiling itself is additive
// across regions and would be re-derived per planet. Computing the combined total
// first and splitting it keeps production identical in every configuration - it
// can neither multiply nor lose output - and the shared regeneration constraint is
// still applied once, over the full set of regions the crew occupies.
//
// The share each planet takes is what that planet's own crew could sustain alone,
// which is what makes a planet with more helpers or richer seams earn more.
function offlineEarningsByPlanet(seconds,pct=offlinePct()){
 const out=[];
 for(let t=0;t<names.length;t++){
  const crew=workers.filter(w=>w.type===t);
  if(!crew.length)continue;
  const total=sustainableRate(t,crew)*seconds*(pct/100);
  if(!(total>0))continue;
  const byBody=new Map();
  for(const w of crew){const b=w.site.region;if(!byBody.has(b))byBody.set(b,[]);byBody.get(b).push(w)}
  if(byBody.size===1){out.push([crew[0].site.region,t,total]);continue}
  // Weight by each planet's own sustainable rate; fall back to crew size only if
  // no planet can sustain anything alone (which cannot happen while total>0).
  let weights=[...byBody].map(([b,c])=>[b,sustainableRate(t,c)]);
  let sum=weights.reduce((a,[,w])=>a+w,0);
  if(!(sum>0)){weights=[...byBody].map(([b,c])=>[b,c.length]);sum=weights.reduce((a,[,w])=>a+w,0)}
  // The last planet takes the remainder so the parts add back to `total` exactly.
  let assigned=0;
  for(let k=0;k<weights.length;k++){
   const share=k===weights.length-1?total-assigned:total*weights[k][1]/sum;
   assigned+=share;
   if(share>0)out.push([weights[k][0],t,share]);
  }
 }
 return out;
}
// Helper motors: one network-wide travel speed for every mining helper. Only the
// walk between deposits and back to the pad gets shorter - mining rate, cargo
// capacity and offline efficiency are all left exactly as they were.
const MOTOR_SPEEDS=[2.8,3.3,3.8,4.4];
const MOTOR_STEPS=[[0,1500,500,0,0,0,0],[0,4000,1500,0,0,0,0],[0,8000,3000,1000,0,0,0]];
let motorLevel=0;
// Motor upgrades unlock one per planetary SYSTEM, not one per region: Kestrel's
// three regions are a single system and Vesper's three are another, so arriving at
// a second Vesper region grants nothing further. Kestrel is the starting system and
// carries no upgrade. Cinder and Veylorn have no regions in the game yet, so the
// lookup below finds none and their gates stay shut - no placeholder worlds and no
// invented conditions. If regions for them are ever added under those names, the
// same lookup opens the gate on its own.
const MOTOR_SYSTEMS=['Vesper','Cinder','Veylorn'];   // gate for motor level 1, 2, 3
const systemRegions=name=>regions.map((r,i)=>i)
 .filter(i=>regions[i].name===name||regions[i].name.startsWith(name+' \u00b7 '));
// 'Reached' means actually landed there: visited is arrival state and is saved.
const systemReached=name=>systemRegions(name).some(i=>visited.has(regions[i].name));
const motorGate=level=>MOTOR_SYSTEMS[level-1]||null;
const motorUnlocked=level=>{const g=motorGate(level);return !!g&&systemReached(g)};
const helperSpeed=()=>MOTOR_SPEEDS[Math.min(motorLevel,MOTOR_SPEEDS.length-1)];
function buyMotorUpgrade(){
 const c=MOTOR_STEPS[motorLevel];
 if(!nearBase()||!c||!motorUnlocked(motorLevel+1)||!canPayGlobal(c))return;
 payGlobal(c,'Helper motors '+MOTOR_SPEEDS[motorLevel+1].toFixed(1)+'/s');   // GLOBAL: network-wide helper speed
 motorLevel++;
 sound(420);toast('Helper motors \u00b7 '+helperSpeed().toFixed(1)+' units per second');saveGame();updateUI();
}
function updateMotorUI(){
 if(hudPanel!=='helpers'||helperTab!=='motors')return;
 const maxed=motorLevel>=MOTOR_STEPS.length,cost=maxed?null:MOTOR_STEPS[motorLevel];
 const now=helperSpeed(),next=maxed?now:MOTOR_SPEEDS[motorLevel+1];
 const gate=maxed?null:motorGate(motorLevel+1),open=!maxed&&motorUnlocked(motorLevel+1);
 $('motor-now').textContent='Level '+motorLevel+' \u00b7 '+now.toFixed(1)+'/s';
 $('motor-next').textContent=maxed?'MAX':'Level '+(motorLevel+1)+' \u00b7 '+next.toFixed(1)+'/s';
 $('motor-gain').textContent=maxed?'\u2014':'\u2212'+Math.round((1-now/next)*100)+'%';
 $('motor-gate').textContent=maxed?'Every motor upgrade has been installed.'
  :open?'Unlocked by the '+gate+' system.'
  :'Unlocks when you reach '+gate+'.';
 let ch='';
 if(!maxed)ch='<span class="off-cost-label">Upgrade cost</span>'+costChips(cost)
  +'<span class="off-cost-note">'+(!open?'Locked until you reach '+gate
   :canPayGlobal(cost)?'\u2713 You can afford this':'Not enough yet')+'</span>';
 const cn=$('motor-cost');if(cn.innerHTML!==ch)cn.innerHTML=ch;
 const b=$('motor-buy');
 b.disabled=maxed||!open||!nearBase()||!canPayGlobal(cost);
 $('motor-buy-label').textContent=maxed?'MAX LEVEL'
  :!open?'Locked \u00b7 reach '+gate
  :'Purchase \u00b7 '+next.toFixed(1)+' units/sec';
 $('motor-why').hidden=maxed||(open&&nearBase()&&afford(cost));
 $('motor-why').textContent=!open?'Unlocks when you reach '+gate+'.'
  :!nearBase()?'Return to the landing pad to upgrade.':'Not enough materials yet.';
}
function buyOfflineUpgrade(){
 const c=OFFLINE_STEPS[offlineLevel];
 if(!nearBase()||!c||!canPayGlobal(c))return;
 payGlobal(c,'Offline efficiency '+((offlineLevel+2)*10)+'%');   // GLOBAL: network-wide
 offlineLevel++;
 sound(420);toast('Offline mining efficiency · '+offlinePct()+'%');saveGame();updateUI();
}
// Helper cards: an icon, who they are, what the next step buys, and the cost as
// colour-coded chips rather than a four-column table.
function stockChip(label,title,color,needed,have,iconClass){
 const short=Math.max(0,Math.ceil(needed-have-1e-8));
 return '<span class="chip '+(short?'chip-short':'chip-ok')+'" title="'+title+'">'
  +(iconClass?'<i class="'+iconClass+'"></i>':'<i style="background:'+color+'"></i>')
  +'<b>'+label+'</b>'
  +'<s>'+fmt(Math.max(0,have))+' / '+fmt(needed)
   +(short?' &middot; '+fmt(short)+' still needed':'')+'</s>'
  +'</span>';
}
function costChips(cost){let h='<span class="chips">';
 for(let k=0;k<cost.length;k++)if(cost[k])
  h+=stockChip(names[k],names[k],colors[k],cost[k],reachableRaw(k));
 return h+'</span>'}
function actionHtml(title,cost,note,tone){
 return '<span class="act-title">'+title+'</span>'+(cost?costChips(cost):'')+(note?'<span class="act-note '+(tone||'')+'">'+note+'</span>':'')}
function updateOfflineUI(){
 if(hudPanel!=='helpers'||helperTab!=='offline')return;
 const maxed=offlineLevel>=OFFLINE_STEPS.length,cost=maxed?null:OFFLINE_STEPS[offlineLevel];
 const now=offlinePct(),next=maxed?now:(offlineLevel+2)*10,hours=offlineCapSeconds()/3600;
 $('net-now').textContent=now+'%';
 $('net-next').textContent=maxed?'MAX':next+'%';
 $('net-window').textContent=hours+'h';
 const away=offlineEarnings(offlineCapSeconds()),ahead=offlineEarnings(offlineCapSeconds(),next);
 let html='';
 if(!away.length)html='<p class="off-empty">Build a helper and its offline yield appears here.</p>';
 else for(const [t,g] of away){
  const n=ahead.find(x=>x[0]===t),gain=n?n[1]-g:0;
  html+='<span class="off-row"><i style="background:'+colors[t]+'"></i><span class="off-name">'+names[t]+'</span>'
   +'<b>'+fmt(g)+'</b>'+(gain>0?'<u></u><em>'+fmt(n[1])+'</em>':'')+'</span>';
 }
 const est=$('net-estimate');if(est.innerHTML!==html)est.innerHTML=html;
 let ch='';
 if(!maxed)ch='<span class="off-cost-label">Upgrade cost</span>'+costChips(cost)+'<span class="off-cost-note">'+(canPayGlobal(cost)?'\u2713 You can afford this':'Not enough yet')+'</span>';
 const cn=$('net-cost');if(cn.innerHTML!==ch)cn.innerHTML=ch;
 const b=$('offline-buy');
 b.hidden=maxed;
 b.disabled=maxed||!nearBase()||!canPayGlobal(cost);
 $('offline-buy-label').textContent=maxed?'Maximum Efficiency':'Upgrade to '+next+'%';
 $('net-why').hidden=maxed||(nearBase()&&afford(cost));
 $('net-why').textContent=!nearBase()?'Return to the landing pad to upgrade.':'Not enough materials yet.';
}
function rate(t){return rates[t]*Math.pow(2,levels[t])*bonus(t)*(moduleCount>=4?1.25:1)}
// Banks the backpack into the local store of `body` - the planet Sprocket is
// standing on. travelTo() passes the departure planet explicitly so a load
// carried to the pad is credited where it was dug, not where the ship lands.
function bankCargo(body=activeRegion){if(!nearBase())return;for(let i=0;i<names.length;i++){if(cargo[i]>0){localDeposit(body,i,cargo[i]);cargo[i]=0}}}
function missing(c){return c.map((n,i)=>Math.max(0,Math.ceil(n-reachableRaw(i))))}
// BUILDING ACROSS WORLDS.
//
// Minerals stay on the world they were mined on, and nothing carries them
// between worlds until the freighter flies. But several things worth building
// need minerals from more than one world at once - the Nav Computer wants
// silicon and circuitry from Avarra and crystal from Prismara - so with a
// strict "pay it all here" rule a fresh game simply stopped at ship module 4.
//
// So a build is stocked rather than bought. Deliver whatever this world can
// spare, fly on, deliver the rest where it is mined, and it completes when the
// last piece is in. This is how the freighter's own hull has always worked;
// drill marks and ship modules now work the same way.
// Anything stocked this way keeps its own running tally, keyed by name.
let pledges={};                      // a new game owes nothing
const emptyPledge=()=>Array(names.length).fill(0);
const pledgeFor=kind=>(pledges[kind] ||= emptyPledge());
function setPledge(kind,v){pledges[kind]=v}
const pledgeShortfall=(kind,cost)=>{
 const p=pledgeFor(kind);
 return cost.map((n,i)=>Math.max(0,(n||0)-(p[i]||0)));
};
const pledgeDone=(kind,cost)=>pledgeShortfall(kind,cost).every(n=>n<=1e-8);
// What this world can put toward it right now.
const pledgeAvailableHere=(kind,cost)=>
 pledgeShortfall(kind,cost).map((n,i)=>Math.min(n,spendableRaw(activeRegion,i,true)));
const pledgeCanAdd=(kind,cost)=>pledgeAvailableHere(kind,cost).some(n=>n>1e-8);
// Hand over whatever is stored here. Partial is the whole point.
function addToPledge(kind,cost,label){
 const take=pledgeAvailableHere(kind,cost);
 const spent=Array(names.length).fill(0);
 let moved=0;
 const p=pledgeFor(kind).length?pledgeFor(kind):emptyPledge();
 for(let i=0;i<take.length;i++){
  if(take[i]<=1e-8)continue;
  const got=drawRaw(activeRegion,i,take[i]);
  if(got.total>1e-8){p[i]=(p[i]||0)+got.total;spent[i]=got.total;moved+=got.total}
 }
 setPledge(kind,p);
 if(moved<=1e-8)return 0;
 telemetry.spend(label,spent,names);
 return moved;
}
// A line saying what is still wanted and where it can be found.
// Where the rest of it is mined, for a world that cannot help with this build.
// A disabled button that does not say where to go is how this game keeps
// needing to be explained out loud.
const fieldWorlds=type=>[...new Set(deposits.filter(d=>d.type===type).map(d=>planetLabel(d.region)))].filter(Boolean);
function pledgeWhere(kind,cost){
 const short=pledgeShortfall(kind,cost);
 const mineHere=[],elsewhere=new Set();
 for(let i=0;i<short.length;i++){
  if(short[i]<=1e-8)continue;
  if(deposits.some(d=>d.type===i&&sameSurface(d.region,activeRegion))){mineHere.push(names[i].toLowerCase());continue}
  for(const d of deposits)if(d.type===i)elsewhere.add(planetLabel(d.region));
 }
 const away=[...elsewhere].filter(Boolean);
 const parts=[];
 if(mineHere.length)parts.push('mine '+mineHere.join(' and ')+' here and deliver it');
 if(away.length)parts.push(away.slice(0,3).join(', ')+(away.length>3?' and others':'')+' for the rest');
 return parts.length?parts.join(' · '):'Nothing available for it yet';
}
function pledgeNote(kind,cost){
 const short=pledgeShortfall(kind,cost);
 const parts=[];
 for(let i=0;i<short.length;i++){
  if(short[i]<=1e-8)continue;
  const worlds=[...new Set(deposits.filter(d=>d.type===i).map(d=>d.region))]
   .map(planetLabel).filter(Boolean);
  parts.push(fmt(Math.ceil(short[i]))+' '+names[i].toLowerCase()
   +(worlds.length?' ('+worlds.slice(0,3).join(', ')+')':''));
 }
 return parts.join(' · ');
}
function upgradeDrill(){let c=drillCosts[drill];if(!nearBase()||!c)return;bankCargo();const label='Drill Mark '+(drill+1); if(!pledgeDone('drill',c)){  const moved=addToPledge('drill',c,label);  if(!pledgeDone('drill',c)){   toast(moved>1e-8?'Delivered '+fmt(moved)+' · still needs '+pledgeNote('drill',c)    :'Nothing here for it · needs '+pledgeNote('drill',c));   sound(moved>1e-8?520:220,.2);saveGame();updateUI();return;  }  sound(660,.3); } setPledge('drill',emptyPledge());/* GLOBAL: Sprocket carries the drill */drill++;basePanel=false;watchConstruction=false;player.bit.material=mat(colors[drillMarks.indexOf(drill)],true);buildEffects.push({part:player.bit,remaining:1.5,total:1.5});burst(ground(player.n,1),colors[drillMarks.indexOf(drill)],20);toast('Drill Mark '+drill+' · '+drillLabel(drill)+' unlocked');sound(900,.3);saveGame();updateUI()}
function applyModuleVisual(i){let angle=i*2.4;let m=box(.7,.4,.9,['#c8d1b7','#98bcae','#99d8df','#bcadcd','#d6d0a0','#a8b7c9','#e4c08d'][i],ship,Math.cos(angle)*1.2,.5+i*.25,Math.sin(angle)*1.2);if(i===4)cyl(.7,.15,.2,'#aeddd3',ship,0,3.7,0);capacity=600*(moduleCount>=2?2:1)*(moduleCount>=6?1.5:1);return m}
function installModule(){let m=modules[moduleCount];if(!nearBase()||!m)return;bankCargo(); if(!pledgeDone('module',m[1])){  const moved=addToPledge('module',m[1],m[0]);  if(!pledgeDone('module',m[1])){   toast(moved>1e-8?'Delivered '+fmt(moved)+' · still needs '+pledgeNote('module',m[1])    :'Nothing here for it · needs '+pledgeNote('module',m[1]));   sound(moved>1e-8?520:220,.2);saveGame();updateUI();return;  }  sound(660,.3); } setPledge('module',emptyPledge());/* GLOBAL: ship modules travel with the ship */let i=moduleCount++;let part=applyModuleVisual(i);part.scale.setScalar(.01);buildEffects.push({part,remaining:2,total:2});basePanel=false;assemblyBody=0;watchConstruction=true;toast(m[0]+' installed · '+m[2]);saveGame();updateUI()}
function upgradeBot(t){let c=botCosts[t].map(n=>Math.ceil(n*15*Math.pow(7,levels[t])));if(!nearBase()||levels[t]>=5||!workers.some(w=>w.type===t))return;const key='upgrade'+t,label=names[t]+' helper upgrade '+(levels[t]+1);if(!pledgeDone(key,c)){ const moved=addToPledge(key,c,label); if(!pledgeDone(key,c)){  toast(moved>1e-8?'Delivered '+fmt(moved)+' \u00b7 still needs '+pledgeNote(key,c):pledgeWhere(key,c));  sound(moved>1e-8?520:220,.2);saveGame();updateUI();return; }}setPledge(key,emptyPledge());/* GLOBAL: raises output for that mineral everywhere */levels[t]++;toast(names[t]+' helpers upgraded · double output');saveGame();updateUI()}
function sound(freq=440,duration=.09){if(muted)return;try{audio??=new AudioContext();if(audio.state==='suspended')audio.resume();let o=audio.createOscillator(),gain=audio.createGain();o.type='sine';o.frequency.setValueAtTime(freq,audio.currentTime);o.frequency.exponentialRampToValueAtTime(freq*.5,audio.currentTime+duration);gain.gain.setValueAtTime(.065,audio.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+duration);o.connect(gain);gain.connect(audio.destination);o.start();o.stop(audio.currentTime+duration)}catch{}}
function toast(s){$('toast').textContent=s;$('toast').style.opacity=1;toastUntil=time+3.5}function burst(pos,c,n=8,to=null){for(let i=0;i<n;i++){let m=mesh(new THREE.BoxGeometry(.12,.12,.12),c);m.position.copy(pos).add(worlds[activeRegion].center);particles.push({m,v:new THREE.Vector3((rand()-.5)*3,(rand()-.5)*3,(rand()-.5)*3).addScaledVector(pos.clone().normalize(),2),life:.7+rand()*.4,max:1,to:to?.clone().add(worlds[activeRegion].center)})}}
function canStand(n,body=activeRegion){return terrainWalkable(n,body)&&!blockers.some(b=>!(b.pad&&!shippingReady())&&(b.field?sameSurface(b.field.region,body):b.region===undefined?body<CINDER_FIRST:sameSurface(b.region,body))&&distance(n,b.n)<b.r+.38)&&!obstacles.some(o=>o.bodies.includes(body)&&distance(n,o.n)<o.r+Math.min(.38,o.r*.55))}
function stepNormal(n,dir,amount){let tangent=dir.clone().projectOnPlane(n);if(tangent.lengthSq()<1e-12)return n.clone();tangent.normalize();let angle=amount/R;return n.clone().multiplyScalar(Math.cos(angle)).addScaledVector(tangent,Math.sin(angle)).normalize()}
function move(r,dir,amount,dt){let old=r.n.clone(),next=stepNormal(old,dir,amount);if(canStand(next,r.site?.region??activeRegion))r.n.copy(next);else{let tangent=dir.clone().projectOnPlane(old).normalize(),side=new THREE.Vector3().crossVectors(old,tangent);for(let sign of [1,-1]){let slide=tangent.clone().addScaledVector(side,sign*1.7).normalize();let candidate=stepNormal(old,slide,amount*.55);if(canStand(candidate,r.site?.region??activeRegion)){r.n.copy(candidate);break}}}let transport=new THREE.Quaternion().setFromUnitVectors(old,r.n);r.forward.applyQuaternion(transport);if(r===player)back.applyQuaternion(transport).projectOnPlane(r.n).normalize();if(old.distanceToSquared(r.n)>1e-12){r.forward.copy(dir).projectOnPlane(r.n).normalize();r.body.position.y=.65+Math.sin(time*19)*.035;for(let w of r.wheels)w.rotation.x+=dt*10;animateSprocket(r,dt,true,false)}else{r.body.position.y=.65+Math.sin(time*2)*.015;animateSprocket(r,dt,false,!!(r===player&&mining))}pose(r,dt)}
// One shared surface navigation graph; routes are computed only when a site is assigned.
// The nav grid and its walk are shared by every route a helper can take: pad to
// field, and field to field. Same obstacle test, so no route cuts through rock.
function navGridFor(body){let navGrid=navGrids.get(body);if(!navGrid){navGrid=[];for(let j=0;j<=NAV_M;j++)for(let i=0;i<NAV_N;i++){let a=j/NAV_M*Math.PI,b=i/NAV_N*Math.PI*2,n=new THREE.Vector3(Math.sin(a)*Math.cos(b),Math.cos(a),Math.sin(a)*Math.sin(b));navGrid.push({n,open:canStand(n,body)})}navGrids.set(body,navGrid)}return navGrid}
// Walkable neighbours are expensive to work out (four clearance samples an edge)
// and never change, so each node computes its list once and every later route
// reuses it. Without this a field-to-field search re-tested the whole grid.
function navNeighbours(navGrid,id,body){
 const e=navGrid[id];
 if(e.nb)return e.nb;
 const N=NAV_N,M=NAV_M,x=id%N,y=Math.floor(id/N),out=[];
 for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
  const yy=y+dy;if(yy<0||yy>M)continue;
  const next=yy*N+(x+dx+N)%N;
  if(!navGrid[next].open)continue;
  const b=navGrid[next].n;let clear=true;
  for(let t=1;t<5&&clear;t++)if(!canStand(e.n.clone().lerp(b,t/5).normalize(),body))clear=false;
  if(clear)out.push(next);
 }
 e.nb=out;return out;
}
// The grid is a regular lat/long lattice, so the nearest node is arithmetic
// rather than a scan of all 6,683 of them on every route request.
function navIndex(navGrid,v){
 const a=Math.acos(THREE.MathUtils.clamp(v.y,-1,1)),b=Math.atan2(v.z,v.x);
 const j0=Math.max(0,Math.min(NAV_M,Math.round(a/Math.PI*NAV_M)));
 const i0=((Math.round(b/(2*Math.PI)*NAV_N)%NAV_N)+NAV_N)%NAV_N;
 if(navGrid[j0*NAV_N+i0]?.open)return j0*NAV_N+i0;
 for(let r=1;r<=8;r++)for(let dj=-r;dj<=r;dj++){
  const jj=j0+dj;if(jj<0||jj>NAV_M)continue;
  for(let di=-r;di<=r;di++){
   if(Math.abs(dj)!==r&&Math.abs(di)!==r)continue;
   const k=jj*NAV_N+(((i0+di)%NAV_N)+NAV_N)%NAV_N;
   if(navGrid[k]?.open)return k;
  }
 }
 let best=-1,bd=Infinity;
 for(let i=0;i<navGrid.length;i++)if(navGrid[i].open){const d=distance(v,navGrid[i].n);if(d<bd){bd=d;best=i}}
 return best;
}
let warmBody=-1,warmIdx=0;
function warmNav(){
 if(flight)return;
 if(warmBody!==activeRegion){warmBody=activeRegion;warmIdx=0}
 const grid=navGrids.get(warmBody);
 if(!grid||warmIdx>=grid.length)return;
 const t0=performance.now();
 while(warmIdx<grid.length&&performance.now()-t0<2){
  const i=warmIdx++;if(grid[i].open&&!grid[i].nb)navNeighbours(grid,i,warmBody);
 }
}
function gridRoute(body,origin,goal,includeOrigin=true,reach=2.15){
 const navGrid=navGridFor(body);
 const start=navIndex(navGrid,origin),goalIdx=navIndex(navGrid,goal);
 if(start<0||goalIdx<0)return null;
 const prev=new Int32Array(navGrid.length).fill(-2);
 const queue=new Int32Array(navGrid.length);let head=0,tail=0;
 queue[tail++]=start;prev[start]=-1;
 let found=-1;
 while(head<tail){
  const id=queue[head++];
  if(id===goalIdx||distance(navGrid[id].n,goal)<reach){found=id;break}
  for(const next of navNeighbours(navGrid,id,body)){
   if(prev[next]!==-2)continue;
   prev[next]=id;queue[tail++]=next;
  }
 }
 if(found<0)return null;
 const path=[];for(let id=found;id!==-1;id=prev[id])path.push(navGrid[id].n.clone());
 path.reverse();if(includeOrigin)path.unshift(origin.clone());return path;
}
// A new structure on the ground changes where helpers may walk. The nav grid
// and the routes drawn on it are both cached and neither notices on its own, so
// a panel dropped on a working helper left it standing inside a blocker with a
// route that ran straight through it - trapped, with no way to recompute.
function rebuildRoutes(body){
 navGrids.delete(body);
 hopCache.clear();
 for(const d of [...routeCache.keys()])if(d.region===body)routeCache.delete(d);
 for(const w of workers){
  if(!w.site||w.site.region!==body)continue;
  let path=botRoute(w.site);
  if(!path){
   // Its seam is walled off now. Give it the nearest one it can still reach.
   const home=workerHome(body);
   const alt=deposits.filter(d=>d.region===body&&d.type===w.type&&d.seen&&botRoute(d))
    .sort((a,b)=>distance(home,a.n)-distance(home,b.n))[0];
   if(alt){w.site=alt;path=botRoute(alt)}
  }
  if(path){w.path=path;w.index=Math.min(w.index,path.length-1)}
 }
}
// Anyone left standing inside a new structure is walked out to the nearest
// ground they are allowed to be on, rather than being sealed in.
function freeTrappedWorkers(body){
 for(const w of workers){
  if(!w.site||w.site.region!==body||canStand(w.n,body))continue;
  let best=null,bestD=Infinity;
  for(let ring=1;ring<=6&&!best;ring++){
   for(let i=0;i<16;i++){
    const a=i*Math.PI/8,r=ring*.9;
    const m=offsetNormal(w.n,Math.cos(a)*r,Math.sin(a)*r);
    if(!canStand(m,body))continue;
    const d=distance(w.n,m);
    if(d<bestD){bestD=d;best=m}
   }
  }
  if(best){w.n.copy(best);w.g.position.copy(ground(best,0,body))}
 }
}
function botRoute(deposit){if(routeCache.has(deposit))return routeCache.get(deposit);const body=deposit.region,path=gridRoute(body,workerHome(body),deposit.n);if(!path)return null;routeCache.set(deposit,path);let points=[];for(let i=1;i<path.length;i++)for(let j=0;j<4;j++)points.push(ground(path[i-1].clone().lerp(path[i],j/4).normalize(),.1));points.push(ground(path[path.length-1],.1));let route=new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),lightMaterial(new THREE.LineBasicMaterial({color:colors[deposit.type],transparent:true,opacity:.35})));worlds[body].details.add(route);return path}
// A walked route from one field straight to the next, so a part-loaded helper
// never has to detour past the pad. Cached per pair; no route line, they would
// crowd the view. Both ends are in the same region by construction.
function fieldRoute(from,to){const key=deposits.indexOf(from)+'>'+deposits.indexOf(to);if(hopCache.has(key))return hopCache.get(key);const stand=botRoute(from),dest=botRoute(to);const path=stand&&dest?gridRoute(to.region,stand[stand.length-1],dest[dest.length-1],false,.05):null;hopCache.set(key,path);return path}
// A field recovers toward its original size whenever it is below full and has
// been left alone, so a half-mined field heals instead of sitting part-empty.
// readyAt is the moment regrowth may resume; any extraction pushes it back.
const REGEN_DELAY=15;
function touchField(d){if(d)d.readyAt=Date.now()+REGEN_DELAY*1000}
// Spires grow from the base and shrink back into it, each lagging the next a
// little so a field visibly thins out rather than moving in lockstep.
function showOre(d){
 if(!d.ore)return;
 const fill=d.total>0?THREE.MathUtils.clamp(d.remaining/d.total,0,1):0;
 if(d.oreFill!==undefined&&Math.abs(d.oreFill-fill)<.004)return;
 d.oreFill=fill;
 const n=d.ore.length,lag=n>1?Math.min(.065,.8/(n-1)):0;
 for(let i=0;i<n;i++){
  const m=d.ore[i];
  const t=THREE.MathUtils.clamp((fill-i*lag)/(1-lag*(n-1)),0,1);
  const s=t*t*(3-2*t);
  const e=Math.max(s,.001);   // never scale to exactly zero, and keep the base exact
  m.visible=s>.012;
  m.scale.y=m.userData.baseSy*e;
  m.position.y=m.userData.baseY+(m.userData.minY||0)*(1-e);
 }
}
function regenRate(d){return d.total/(d.regrowth||45)}
function regenCatchUp(d){if(d.lava)return;   // a cooled pool only refills by pouring water
 const idle=(Date.now()-d.readyAt)/1000;if(idle>0&&d.remaining<d.total)d.remaining=Math.min(d.total,d.remaining+regenRate(d)*idle)}
function drawFromField(d,amount){if(!d||amount<=0||d.remaining<=0||iceBlocked(d))return 0;const got=Math.min(amount,d.remaining);d.remaining=Math.max(0,d.remaining-got);touchField(d);return got}
// A helper only ever works fields in its own region - its body and its route both
// belong to that world. Quietest field first, then nearest, so bots spread out.
function nextSite(bot){const home=workerHome(bot.site.region),load=d=>workers.filter(w=>w!==bot&&w.site===d).length;
 for(const d of deposits.filter(d=>d.type===bot.type&&d.region===bot.site.region&&d.seen&&d.remaining>0&&!iceBlocked(d)).sort((a,b)=>load(a)-load(b)||distance(home,a.n)-distance(home,b.n)))
  if(d===bot.site||botRoute(d))return d;
 return null}
// A new helper works the planet it was bought on. Saved helpers keep whatever
// deposit they already hold - this only picks a site for a fresh purchase.
function chooseBotSite(type){return deposits.filter(d=>d.type===type&&d.seen&&regionOpen(d.region)&&d.region===activeRegion).sort((a,b)=>workers.filter(w=>w.site===a).length-workers.filter(w=>w.site===b).length||distance(homeNormal,a.n)-distance(homeNormal,b.n))[0]}
function buyBot(type){if(!built||buildTime>0||!nearBase())return;let site=chooseBotSite(type),cost=costOfBot(type);if(!botMineable(type)||!unlocked(type)||workers.filter(w=>w.type===type).length>=5||workers.length>=18+moduleCount*6)return;const key='helper'+type,label=names[type]+' helper '+(workers.filter(w=>w.type===type).length+1);if(!pledgeDone(key,cost)){ const moved=addToPledge(key,cost,label); if(!pledgeDone(key,cost)){  toast(moved>1e-8?'Delivered '+fmt(moved)+' \u00b7 still needs '+pledgeNote(key,cost):pledgeWhere(key,cost));  sound(moved>1e-8?520:220,.2);saveGame();updateUI();return; }}if(!site){ const w=fieldWorlds(type); toast('Stocked and ready \u00b7 assemble it beside a '+names[type].toLowerCase()+' field'+(w.length?' on '+w.slice(0,2).join(' or '):'')); sound(520,.2);saveGame();updateUI();return;}let route=botRoute(site);if(!route){toast('No way for a helper to walk there \u00b7 a canyon or a structure is in the way \u00b7 pick a nearer field');return}/* LOCAL: assembled at the base on the planet Sprocket is standing on */setPledge(key,emptyPledge());pendingType=type;assemblyBody=site.region;pendingRoute={site,path:route};buildTime=BOT_BUILD_BASE+BOT_BUILD_STEP*type;buildEndsAt=Date.now()+buildTime*1000;basePanel=false;watchConstruction=true;saveGame();toast('Constructing '+names[type].toLowerCase()+' helper');sound(650,.3);updateUI()}
function assemblyExit(body){let n=assemblers[body].position.clone().normalize(),home=workerHome(body),exit=stepNormal(n,home.clone().projectOnPlane(n),1.65);return canStand(exit,body)?exit:home}
function spawnBot(){let site=pendingRoute?.site??deposits[0],path=pendingRoute?.path??botRoute(site);if(!path){toast('No way for a helper to walk there \u00b7 pick a field on this side of the canyon');return}worker=initRobot(robot(colors[pendingType]),assemblyExit(site.region));worlds[site.region].details.add(worker.g);worker.type=pendingType;worker.accrued=0;worker.site=site;worker.path=path;worker.index=0;worker.phase='out';worker.wait=0;workers.push(worker);pendingRoute=null;toast(names[worker.type]+' helper online · '+workers.length+' bots working')}
const BOT_BUILD_BASE=20,BOT_BUILD_STEP=18;   // seconds: 20s for the first mineral, 236s for the last
const HELPER_TABS=['mining','cargo','motors','offline'];let helperTab='mining';
let mineralPick=0;
function pickMineral(i){if(mineralPick===i)return;mineralPick=i;sound(340);updateUI()}
const HUD_PANELS=['storage','helpers','projects','travel'];let hudPanel='';
function showHudPanel(n){storageFocus='';hudPanel=hudPanel===n?'':n;if(hudPanel)closeHud(hudPanel);mining=false;sound(360);updateUI()}
for(let i=0;i<names.length;i++){$('bot-'+i).onclick=()=>buyBot(i);$('upgrade-'+i).onclick=()=>upgradeBot(i)}for(const t of HELPER_TABS)$('tab-'+t).onclick=()=>setHelperTab(t);for(let i=0;i<names.length;i++)$('mrail-'+i).onclick=()=>pickMineral(i);for(const n of HUD_PANELS){$(n+'-toggle').onclick=()=>showHudPanel(n);$('close-'+n).onclick=()=>showHudPanel(n)}$('drill-buy').onclick=upgradeDrill;$('module-buy').onclick=installModule;$('smelt-research').onclick=startSmeltResearch;$('smelt-build').onclick=buildSmelter;$('solar-research').onclick=startSolarResearch;$('solar-build').onclick=startSolarPlacement;$('solar-place').onclick=placeSolarPanel;$('solar-cancel').onclick=cancelSolarPlacement;$('pad-build').onclick=startPadPlacement;$('offline-buy').onclick=buyOfflineUpgrade;$('motor-buy').onclick=buyMotorUpgrade;$('drilltip-buy').onclick=startDrillTip;$('aether-buy').onclick=startAetherTool;$('ship-contribute').onclick=contributeShip;$('pad-place').onclick=placeCargoPad;$('pad-cancel').onclick=cancelPadPlacement;$('smelter-help-close').onclick=dismissSmelterHelp;
function makeAssembler(){built=true;buildTime=0;assembler=new THREE.Group();assembler.position.set(-.7,height(-.7,8),8);scene.add(assembler);box(2.1,.3,2,'#4c626a',assembler,0,.15,0);for(let x of [-.8,.8])box(.3,1.8,.4,'#d4d7be',assembler,x,1,0);box(2, .4,.55,'#d4d7be',assembler,0,1.9,0);box(1.1,.14,.6,'#acd8aa',assembler,0,.45,0);wrapObject(assembler);blockers.push({x:-.7,z:8,r:1,n:normalAt(-.7,8),region:0});
 // The smelter stands next to the workshop, small and self-contained.
 smelter=new THREE.Group();smelter.position.set(SMELTER_AT.x,height(SMELTER_AT.x,SMELTER_AT.z),SMELTER_AT.z);scene.add(smelter);
 box(1.35,.26,1.25,'#4c626a',smelter,0,.13,0);
 cyl(.5,.6,1,'#d8a24a',smelter,0,.76,0,10);
 cyl(.2,.28,.66,'#8d6a3a',smelter,0,1.56,0,8);
 box(.52,.36,.1,'#2b1f14',smelter,0,.62,.58);
 smelterGlow=box(.4,.24,.07,'#6d4420',smelter,0,.62,.63);
 smelterDrum=cyl(.3,.3,.18,'#c9d5c1',smelter,0,1.26,0,8);
 box(.72,.1,.42,'#acd8aa',smelter,0,.3,-.78);
 for(const x of [-.56,.56])box(.12,.5,.12,'#8f9c8a',smelter,x,.4,0);
 wrapObject(smelter);
 smelterN=normalAt(SMELTER_AT.x,SMELTER_AT.z);
 // hidden until it has been researched and paid for
 smelter.visible=false;for(let i=0;i<15;i++){let t=i/14,x=base.x+(deposits[0].x-base.x)*t,z=base.z+(deposits[0].z-base.z)*t;let m=mesh(new THREE.SphereGeometry(.065,5,4),'#d6ecb6');m.position.copy(ground(normalAt(x,z),.07))}}
function interact(){{const sp=salvagePrompt();if(sp){sp.go();return}}
 {const f=nearFormation();
  if(f){
   if(!specialDrill){toast('Reinforced Formation \u00b7 needs the Reinforced Drill Tip');sound(200);return}
   miningGiant=miningGiant===f?null:f;mining=false;mineProgress=0;sound(350);return;
  }}
 if(target&&target.remaining>0&&unlocked(target.type)&&cargo.reduce((a,b)=>a+b,0)<capacity){mining=!mining;pausedDeposit=mining?null:target;mineProgress=0;sound(350)}}$('action').onclick=interact;$('smelt').onclick=startSmeltJob;$('collect-ingots').onclick=collectIngots;$('smelt-less').onclick=()=>adjustSmelt(-1);$('smelt-more').onclick=()=>adjustSmelt(1);$('sound').onclick=()=>{muted=!muted;$('sound').textContent=muted?'Sound off':'Sound on';sound(600)};$('view').onclick=()=>{planetView=!planetView;targetZoom=planetView?57:36;$('view').textContent=planetView?'Follow robot':'Planet view'};
addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' ','e','E'].includes(e.key))e.preventDefault();keys[e.key.toLowerCase()]=true;if(e.key.toLowerCase()==='e'&&!e.repeat)interact()});addEventListener('keyup',e=>keys[e.key.toLowerCase()]=false);addEventListener('blur',()=>{keys={};stick.set(0,0)});
let pointers=new Map(),prevPinch=0;renderer.domElement.addEventListener('pointerdown',e=>{if(e.pointerType==='touch'){startFloatingJoy(e);return}pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});renderer.domElement.setPointerCapture(e.pointerId)});renderer.domElement.addEventListener('pointermove',e=>{if(e.pointerId===joyId){joystick(e);return}let old=pointers.get(e.pointerId);if(!old)return;if(pointers.size===1)targetYaw-=(e.clientX-old.x)*.007;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){let [a,b]=[...pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y);if(prevPinch)targetZoom=Math.max(13,Math.min(75,targetZoom+(prevPinch-d)*.12));prevPinch=d}});for(let event of ['pointerup','pointercancel'])renderer.domElement.addEventListener(event,e=>{if(e.pointerId===joyId)endFloatingJoy();pointers.delete(e.pointerId);prevPinch=0});renderer.domElement.addEventListener('wheel',e=>{e.preventDefault();targetZoom=Math.max(13,Math.min(75,targetZoom+e.deltaY*.04))},{passive:false});addEventListener('wheel',e=>{if(e.ctrlKey)e.preventDefault()},{passive:false,capture:true});for(const g of ['gesturestart','gesturechange','gestureend'])addEventListener(g,e=>e.preventDefault(),{passive:false});let joyId=null;const joy=$('stick');function joystick(e){let b=joy.getBoundingClientRect(),x=e.clientX-(joyOrigin?.x??(b.left+b.width/2)),y=e.clientY-(joyOrigin?.y??(b.top+b.height/2)),l=Math.hypot(x,y);if(l>38){x*=38/l;y*=38/l}stick.set(x/38,y/38);$('knob').style.transform=`translate(${x}px,${y}px)`}joy.onpointerdown=e=>{joyId=e.pointerId;joy.setPointerCapture(e.pointerId);joystick(e)};joy.onpointermove=e=>{if(e.pointerId===joyId)joystick(e)};joy.onpointerup=joy.onpointercancel=()=>endFloatingJoy();
function costButton(button,title,cost,note='',network=false){
const have=network?(i=>regions.reduce((a,_,b)=>a+localRaw(b,i),0)+legacyRaw(i)):(i=>reachableRaw(i));
let html='<strong>'+title+'</strong>';
if(cost){html+='<span class="cost-grid cost-head"><span>Mineral</span><span>'+(network?'In network':'In ship')+'</span><span>Cost</span><span>Still need</span></span>';for(let i=0;i<cost.length;i++)if(cost[i]){let short=Math.max(0,Math.ceil(cost[i]-have(i)-1e-8));html+='<span class="cost-grid"><span>'+names[i]+'</span><span>'+fmt(have(i))+'</span><span>'+fmt(cost[i])+'</span><span class="'+(short?'cost-short':'cost-met')+'">'+(short?fmt(short):'✓ Met')+'</span></span>'}html+='<span class="cost-note">'+(note||(cost.every((n,k)=>!n||have(k)+1e-8>=n)?'Ready to build':'Gather the amounts under Still need'))+'</span>'}else if(note)html+='<span class="cost-note">'+note+'</span>';
const host=$(button.id+'-body')||button;if(host.innerHTML!==html)host.innerHTML=html;
}
function setHelperTab(t){if(helperTab===t||!HELPER_TABS.includes(t))return;helperTab=t;sound(360);updateUI()}
// BUILD AND WORKSHOP ARE ONE PLACE.
//
// They were two separate buttons holding two halves of the same job - pads and
// the smelter in one, the drill and the equipment in the other - and nothing
// said which half held what. One panel now, two tabs, and either nav button
// opens it on its own tab.
let buildTab='projects';
function setBuildTab(t){
 if(t!=='projects'&&t!=='workshop')return;
 if(buildTab!==t)sound(360);
 buildTab=t;basePanel=(t==='workshop');hudPanel='projects';
 updateUI();
}
function openBuildPanel(tab){
 setBuildTab(tab);
 if(hudPanel!=='projects'){hudPanel='projects';closeHud('projects')}
 updateUI();
}
function syncBuildTabs(){
 for(const strip of [$('projects-panel'),$('bots')])
  for(const b of strip.querySelectorAll?.('.panel-tab')||[]){
   const on=b.dataset.tab===buildTab;
   if(b.getAttribute('aria-selected')!==String(on))b.setAttribute('aria-selected',String(on));
  }
}
// What each world is worth going to - the question the travel list never
// answered. Only minerals you have actually found there are named, so the list
// fills in as you explore rather than spoiling what is ahead.
const worldMinerals=body=>{
 const seen=new Set();
 for(const d of deposits)if(sameSurface(d.region,body)&&(d.seen||visited.has(regions[body].name)))seen.add(d.type);
 return [...seen].sort((a,b)=>a-b);
};
function worldMineralHtml(body){
 const list=worldMinerals(body);
 if(!list.length)return '<span class="tr-min tr-min-none">Not surveyed yet</span>';
 return '<span class="tr-min">'+list.map(i=>
  '<span class="tr-m"><i style="background:'+colors[i]+'"></i>'+names[i]+'</span>').join('')+'</span>';
}
function updateHudPanels(){const onBuild=hudPanel==='projects';for(const n of HUD_PANELS){$(n+'-panel').hidden=n==='projects'?!(onBuild&&buildTab==='projects'):hudPanel!==n;$(n+'-toggle').setAttribute('aria-expanded',String(hudPanel===n))}}
function updateHelperTabs(){for(const t of HELPER_TABS){const on=helperTab===t;$('hb-'+t).hidden=!on;const b=$('tab-'+t);b.classList.toggle('on',on);b.setAttribute('aria-selected',String(on))}}
function updateDrillTipUI(){
 const row=$('ws-drilltip'),btn=$('drilltip-buy'),note=$('drilltip-note');
 row.hidden=!drillTipUnlocked()&&!specialDrill&&!drillTipRunning();
 if(row.hidden)return;
 let html='';
 if(specialDrill)html='<span class="off-cost-note">\u2713 Installed \u00b7 reinforced formations can be broken</span>';
 else if(drillTipRunning()){
  const left=Math.max(0,Math.ceil((drillTipEndsAt-Date.now())/1000));
  const pct=Math.round(100*(1-left/(DRILLTIP.ms/1000)));
  html='<span class="tip-progress"><i style="width:'+pct+'%"></i></span>'
   +'<span class="off-cost-note">Manufacturing \u00b7 '+Math.floor(left/60)+'m '+String(left%60).padStart(2,'0')+'s left</span>';
 }else{
  const shortI=Math.max(0,DRILLTIP.ingots-ingots);
  html='<span class="chips">'+stockChip('Ingots','Aluminum Ingots','#f6d36a',DRILLTIP.ingots,ingots,'ingot')+'</span>'
   +costChips(pledgeShortfall('drilltip',DRILLTIP.cost))
   +(pledgeCanAdd('drilltip',DRILLTIP.cost)||pledgeDone('drilltip',DRILLTIP.cost)?''
     :'<span class="off-cost-note">'+pledgeWhere('drilltip',DRILLTIP.cost)+'</span>');
 }
 if(note.innerHTML!==html)note.innerHTML=html;
 btn.hidden=specialDrill||drillTipRunning();
 const tipReady=pledgeDone('drilltip',DRILLTIP.cost),tipStarted=pledgeFor('drilltip').some(n=>n>0);
 btn.disabled=!nearBase()||!(tipReady||pledgeCanAdd('drilltip',DRILLTIP.cost));
 $('drilltip-label').textContent=tipReady
  ? (ingots>=DRILLTIP.ingots?'Manufacture \u00b7 5 minutes':'Needs '+fmt(DRILLTIP.ingots-ingots)+' more ingots')
  : tipStarted?'Deliver more for the drill tip':'Start the drill tip';
}
function updateAetherToolUI(){
 const row=$('ws-aether'),btn=$('aether-buy'),note=$('aether-note');
 row.hidden=!aetherFound&&!aetherTool&&!aetherToolRunning();
 if(row.hidden)return;
 let html='';
 if(aetherTool)html='<span class="off-cost-note">\u2713 Installed \u00b7 Aetherite seams can be extracted</span>';
 else if(aetherToolRunning()){
  const left=Math.max(0,Math.ceil((aetherToolEndsAt-Date.now())/1000));
  const pct=Math.round(100*(1-left/(AETHERTOOL.ms/1000)));
  html='<span class="tip-progress"><i style="width:'+pct+'%"></i></span>'
   +'<span class="off-cost-note">Manufacturing \u00b7 '+Math.floor(left/60)+'m '+String(left%60).padStart(2,'0')+'s left</span>';
 }else{
  const shortI=Math.max(0,AETHERTOOL.ingots-ingots);
  html='<span class="chips">'+stockChip('Ingots','Aluminum Ingots','#f6d36a',AETHERTOOL.ingots,ingots,'ingot')+'</span>'
   +costChips(AETHERTOOL.cost);
 }
 if(note.innerHTML!==html)note.innerHTML=html;
 btn.hidden=aetherTool||aetherToolRunning();
 btn.disabled=!nearBase()||!aetherToolAfford();
 $('aether-label').textContent='Manufacture \u00b7 5 minutes';
}
function updateBotsUI(){let near=nearBase();updateDrillTipUI();updateAetherToolUI();updateTorchUI();updateStokerUI();updateRefineryUI();updatePlayClock();syncBuildTabs();updateCargoUI();updateProjectsUI();updateOfflineUI();updateMotorUI();updateHelperTabs();updateHudPanels();$('watch-build').textContent=watchConstruction?'Return to robot':'Watch assembly';$('construction').hidden=buildTime<=0&&!watchConstruction;$('construction-label').textContent=buildTime>0?'Building '+names[pendingType]+' helper · '+Math.ceil(buildTime)+'s · '+assemblyStage():'Ship & assembler · move to return';$('construction-progress').value=1-buildTime/Math.min(900,30*Math.pow(1.55,pendingType));$('base-toggle').hidden=false;$('base-toggle').disabled=false;$('base-toggle').setAttribute('aria-expanded',String(hudPanel==='projects'));$('base-toggle').title='Everything you build \u00b7 projects, drill, modules and equipment';$('bots').hidden=!(hudPanel==='projects'&&buildTab==='workshop');$('bot-status').textContent=buildTime>0?'Assembling '+names[pendingType]+' helper · '+Math.ceil(buildTime)+'s':workers.length+' / '+(18+moduleCount*6)+' helpers · 50 per trip · bay ready'; if(!botMineable(mineralPick))mineralPick=0;   // was >=10, which made the Cinder minerals unclickable
 if(hudPanel==='helpers'&&helperTab==='mining')
for(let i=0;i<names.length;i++){
 const seen=!!chooseBotSite(i),count=workers.filter(w=>w.type===i).length,cost=costOfBot(i);
 const rail=$('mrail-'+i),card=$('hcard-'+i),on=i===mineralPick;
 rail.hidden=!botMineable(i);card.hidden=!botMineable(i)||!on;
 if(botMineable(i)){   // was i<10, which left the Cinder minerals as empty rows
  rail.setAttribute('aria-selected',String(on));
  rail.dataset.on=on?'1':'';
  rail.style.setProperty('--m',colors[i]);
  const locked=lockReason(i);
  const r='<span class="mrail-dot" style="background:'+colors[i]+'"></span>'
   +'<span class="mrail-name">'+names[i]+'</span>'
   +'<span class="mrail-meta">'+(locked?'Locked':count+'/5 · Lv '+levels[i])+'</span>';
  if(rail.innerHTML!==r)rail.innerHTML=r;
  card.style.setProperty('--m',colors[i]);
  const head='<span class="hc-badge" style="background:'+colors[i]+'"></span>'
   +'<span class="hc-name">'+names[i]+' helpers</span>'
   +'<span class="hc-stats"><b>'+count+'/5</b> built<em>Level '+levels[i]+(levels[i]>=5?' · max':'')+'</em></span>';
  if($('hc-'+i).innerHTML!==head)$('hc-'+i).innerHTML=head;
  const eff=lockReason(i)||'Mines '+names[i]+' from nearby fields and carries 50 back to the pad each trip.';
  if($('md-eff-'+i).textContent!==eff)$('md-eff-'+i).textContent=eff;
 }
 const button=$('bot-'+i);
 const hKey='helper'+i,hReady=pledgeDone(hKey,cost),hStarted=pledgeFor(hKey).some(n=>n>0); button.disabled=!near||!unlocked(i)||count>=5||workers.length>=18+moduleCount*6||buildTime>0||!( (hReady&&seen) || pledgeCanAdd(hKey,cost) );
 const note=lockReason(i)||(!near?'Return to the landing pad':count>=5?'Maximum of 5 helpers reached':hReady&&!seen?'Stocked \u00b7 assemble beside a '+names[i].toLowerCase()+' field'+((w=>w.length?' on '+w.slice(0,2).join(' or '):'')(fieldWorlds(i))):!seen&&!pledgeCanAdd(hKey,cost)?'No '+names[i].toLowerCase()+' field here \u00b7 '+pledgeWhere(hKey,cost):!hReady&&!pledgeCanAdd(hKey,cost)?pledgeWhere(hKey,cost):!hReady&&pledgeCanAdd(hKey,cost)?(hStarted?'Part delivered \u00b7 ':'Deliver what is here \u00b7 ')+'still needs '+pledgeNote(hKey,cost):buildTime>0?(pendingType===i?'Building · '+Math.ceil(buildTime)+'s remaining':'Construction bay busy'):workers.length>=18+moduleCount*6?'Fleet full · install a ship module':canPayLocal(activeRegion,cost)?'Ready · '+Math.ceil(30*Math.pow(1.55,i))+'s to build':'Not enough materials');
 const bh=actionHtml(hReady&&!seen?'Stocked':hStarted&&!hReady?'Deliver more':'Build helper',pledgeShortfall(hKey,cost),note,hReady&&seen&&!button.disabled?'good':'');
 if(button.innerHTML!==bh)button.innerHTML=bh;
 const up=$('upgrade-'+i),uc=botCosts[i].map(n=>Math.ceil(n*15*Math.pow(7,levels[i])));
 const uKey='upgrade'+i,uReady=pledgeDone(uKey,uc),uStarted=pledgeFor(uKey).some(n=>n>0); up.disabled=!near||!count||levels[i]>=5||!(uReady||pledgeCanAdd(uKey,uc));
 const uh=levels[i]>=5?actionHtml('Fully upgraded',null,'Level 5 reached','good')
  :actionHtml(uStarted&&!uReady?'Deliver more':'Upgrade to Lv '+(levels[i]+1),pledgeShortfall(uKey,uc),!count?'Build a helper first':!near?'Return to the landing pad':!uReady&&!pledgeCanAdd(uKey,uc)?pledgeWhere(uKey,uc):uStarted&&!uReady?'Part delivered \u00b7 '+pledgeNote(uKey,uc):'Doubles mining output',!count||!near?'':uReady?'good':'');
 if(up.innerHTML!==uh)up.innerHTML=uh;
 // Ship in whatever the next helper - or, once all five stand, the next
 // upgrade - still needs from the other worlds, without leaving this card.
 {const sb=$('ship-'+i);
  const want=!unlocked(i)?null:!hReady&&count<5?pledgeShortfall(hKey,cost)
   :count&&levels[i]<5&&!uReady?pledgeShortfall(uKey,uc):null;
  const list=want?shipListFor(want):[];
  sb.hidden=!list.length;
  if(list.length){
   sb.disabled=false;
   const sh='<strong>Ship in what\u2019s needed \u00b7 '+(!hReady&&count<5?'next helper':'upgrade to Lv '+(levels[i]+1))+'</strong><small>'
    +list.map(q=>fmt(q.amount)+' '+names[q.type].toLowerCase()).join(' + ')
    +' \u00b7 from your other worlds</small>';
   if(sb.innerHTML!==sh)sb.innerHTML=sh;
   sb.onclick=()=>shipWhatsMissing(want);
  }}
}
let dc=drillCosts[drill];{const started=dc&&pledgeFor('drill').some(n=>n>0),ready=dc&&pledgeDone('drill',dc); $('drill-buy').disabled=!dc||!(ready||pledgeCanAdd('drill',dc)); costButton($('drill-buy'),!dc?'Drill complete':ready?'Build drill Mark '+(drill+1)  :(started?'Deliver more for drill Mark ':'Start drill Mark ')+(drill+1),  dc?pledgeShortfall('drill',dc):null,
  dc&&!ready&&!pledgeCanAdd('drill',dc)?pledgeWhere('drill',dc):'');}let m=modules[moduleCount];{const started=m&&pledgeFor('module').some(n=>n>0),ready=m&&pledgeDone('module',m[1]); $('module-buy').disabled=!m||!(ready||pledgeCanAdd('module',m[1])); costButton($('module-buy'),!m?'Ship complete':ready?'Install '+m[0]  :(started?'Deliver more for '+m[0]:'Start '+m[0]),  m?pledgeShortfall('module',m[1]):null,
  m&&!ready&&!pledgeCanAdd('module',m[1])?pledgeWhere('module',m[1]):'');}for(let i=0;i<regions.length;i++){let b=$('travel-'+i),r=regions[i];if(!b)continue;const here=i===activeRegion,needMod=moduleCount<r.required,needDrill=drill<(r.requiredDrill||1),needVisit=r.requiredVisit!==undefined&&!visited.has(regions[r.requiredVisit].name);b.disabled=here||needMod||needDrill||needVisit;const note=here?'You are here':needMod?'Locked \u00b7 build '+(i===1||r.station?'Landing Struts':i===2?'Fusion Core':'Warp Drive')+' in the Workshop':needDrill?'Locked \u00b7 needs Drill Mark '+r.requiredDrill+' \u00b7 build it in the Workshop':needVisit?'Locked \u00b7 reach '+planetLabel(r.requiredVisit)+' first':'Ready to launch';b.dataset.state=here?'here':(needMod||needDrill||needVisit)?'locked':'open';const h='<strong>'+r.name+'</strong><span class="cost-note">'+note+'</span>'+(r.station?'<span class="tr-min">Salvage &amp; construction base \u00b7 in orbit</span>':worldMineralHtml(i))+salvageTravelTag(i);if(b.innerHTML!==h)b.innerHTML=h} $('module-effect').textContent=m?m[2]:'Warp Drive ready · Vesper available in destinations.';
 const rBtn=$('smelt-research');
 rBtn.hidden=smelterState.built;
 if(!rBtn.hidden){
  const left=researchSecondsLeft();
  rBtn.disabled=!researchReady()||!nearBase();
  $('smelt-research-label').textContent=researchDone?'Smelting learned'
   :researchRunning()?'Researching smelting · '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' left'
   :aluminumLifetime>=SMELT_RESEARCH.need?'Learn to Smelt'
   :'Learn to Smelt · '+fmt(aluminumLifetime)+' / '+fmt(SMELT_RESEARCH.need)+' aluminum mined';
 }
 const sR=$('solar-research');
 sR.hidden=!researchDone||solarState.built;
 if(!sR.hidden){
  const left=solarSecondsLeft();
  sR.disabled=!solarReady()||!nearBase();
  $('solar-research-label').textContent=solarDone?'Solar power learned'
   :solarRunning()?'Researching solar power · '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' left'
   :'Learn Solar Power';
 }
}
const mmss=sec=>Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
// The smelter chain speaks through the same gold objective line as everything
// else. It only speaks up once there is something to act on, so it never
// talks over the normal drill and module goals.
function smelterGoal(){
 if(smelterState.built&&solarState.built)return null;
 if(researchRunning())return 'Researching smelting · '+mmss(researchSecondsLeft())+' left';
 if(!researchDone)return aluminumLifetime>=SMELT_RESEARCH.need?'Ready: Learn to Smelt · open the workshop at the ship':null;
 if(!smelterState.built)return canPayLocal(SMELTER_BODY,SMELTER_COST)
  ?'Ready: Build Aluminum Smelter · open the workshop at the ship'
  :'Build Aluminum Smelter · still need '+bill(missing(SMELTER_COST));
 if(solarRunning())return 'Researching solar power · '+mmss(solarSecondsLeft())+' left';
 if(!solarDone)return 'Ready: Learn Solar Power · open the workshop at the ship';
 if(!solarState.built)return afford(SOLAR.cost)
  ?'Ready: Build Solar Panel · open the workshop, then pick a spot on the ground'
  :'Build Solar Panel · still need '+bill(missing(SOLAR.cost));
 return null;
}
// Aetherite's own short chain: find a seam, build the rig, then work them. Like
// the smelter chain it only speaks when there is a step left to take.
function aetherGoal(){
 if(!aetherFound)return visited.has(regions[4].name)
  ?'Nyxara · find the Aetherite formation · drop a light to search in the dark'
  :'Travel to Nyxara · rare Aetherite is found nowhere else';
 if(aetherToolRunning())
  return 'Building the Aetherite Extraction Tool · '+mmss(Math.max(0,Math.ceil((aetherToolEndsAt-Date.now())/1000)))+' left';
 if(!aetherTool){
  const shortI=Math.max(0,AETHERTOOL.ingots-ingots),need=bill(missing(AETHERTOOL.cost));
  if(!shortI&&!need)return 'Ready: Manufacture the Aetherite Extraction Tool · open the workshop at the ship';
  return 'Aetherite Extraction Tool · still need '
   +[shortI?fmt(shortI)+' aluminum ingots':'',need].filter(Boolean).join(' + ');
 }
 return null;
}
let goalInfo=null;
function goalProgress(c){let have=0,want=0;for(let i=0;i<c.length;i++)if(c[i]){want+=c[i];have+=Math.min(reachableRaw(i),c[i])}return want?have/want:1}
// What to actually DO about a build, in one sentence, given where you are
// standing. A cost list on its own never told anyone that a build can be part
// delivered here and finished somewhere else.
function buildSteps(kind,cost,label,where){
 if(pledgeDone(kind,cost))return label+' · everything delivered · '+(where||'finish it at the ship');
 const short=pledgeShortfall(kind,cost);
 const stored=[],digHere=[],away=[],worlds=new Set();
 for(let i=0;i<short.length;i++){
  if(short[i]<=1e-8)continue;
  if(spendableRaw(activeRegion,i,true)>1e-8){stored.push(names[i].toLowerCase());continue}
  if(deposits.some(d=>d.type===i&&sameSurface(d.region,activeRegion))){digHere.push(names[i].toLowerCase());continue}
  away.push(fmt(Math.ceil(short[i]))+' '+names[i].toLowerCase());
  for(const d of deposits)if(d.type===i)worlds.add(planetLabel(d.region));
 }
 const over=[...worlds].filter(Boolean).slice(0,2).join(' and ');
 const rest=away.length?away.join(' and ')+(over?' on '+over:''):'';
 const after=[];
 if(digHere.length)after.push('mine '+digHere.join(' and ')+' here');
 if(rest)after.push(rest);
 const tail=after.length?' · then '+after.join(' · '):' · that finishes it';
 if(stored.length)return 'At the ship here, press '+label+' to hand over the '+stored.join(' and ')+tail;
 if(digHere.length)return 'Mine '+digHere.join(' and ')+' here, deliver it at the ship, then press '+label
  +(rest?' · then '+rest:'');
 return rest?'Nothing here for '+label+' · fly for '+rest:label+' · nothing available for it yet';
}
function nextGoal(){goalInfo=null;let explain=(label,cost,effect,steps,kind)=>{const payable=cost.every((n,k)=>!n||reachableRaw(k)+1e-8>=n);goalInfo={label,cost,effect,ready:payable,kind};if(steps)return steps;return payable?'Ready: '+label+' at the ship · '+effect:label+' · still need '+bill(missing(cost))};if(!workers.length)return explain('Build your first Aluminum helper',costOfBot(0),'gathers while you explore',(workers.length?null:(cargo.reduce((a,b)=>a+b,0)>0?'Carry what you are holding back to the ship \u00b7 follow the arrow':canPayLocal(activeRegion,costOfBot(0))?'At the ship, open Helpers and build an Aluminum helper \u00b7 it mines while you explore':'Mine aluminum, carry it to the ship, then build an Aluminum helper from the Helpers panel')));const sg=smelterGoal();if(sg)return sg;let m=modules[moduleCount],dc=drillCosts[drill];if(!unlocked(drillMarks.indexOf(drill))&&m)return explain(m[0],m[1],m[2]);if(dc&&pledgeCanAdd('drill',dc)||dc&&pledgeDone('drill',dc))return explain('Drill Mark '+(drill+1),pledgeShortfall('drill',dc),'unlocks '+drillLabel(drill+1),buildSteps('drill',dc,'Drill Mark '+(drill+1),'build it at the ship'),'drill');if(m&&(pledgeCanAdd('module',m[1])||pledgeDone('module',m[1])))return explain(m[0],pledgeShortfall('module',m[1]),m[2],buildSteps('module',m[1],m[0],'install it at the ship'),'module');if(dc)return explain('Drill Mark '+(drill+1)+' for '+drillLabel(drill+1),pledgeShortfall('drill',dc),'',buildSteps('drill',dc,'Drill Mark '+(drill+1),'build it at the ship'),'drill');if(m)return explain(m[0],pledgeShortfall('module',m[1]),m[2],buildSteps('module',m[1],m[0],'install it at the ship'),'module');// Drill and modules are maxed, so the Aetherite rig is the last thing left to
 // build. Name the step the player is actually on - a bare tally of what they
 // already hold reads as a goal that is somehow never finished.
 const ag=aetherGoal();if(ag)return ag;
 return 'Nyxara · work the Aetherite seams · '+fmt(reachableRaw(AETHERITE)+cargo[AETHERITE])+' recovered so far'}
// Quick-reference only: what this region yields, plus whatever the current goal
// still needs. Storage stays the authoritative full inventory.
let storageFocus='';
function railMinerals(){
 const want=new Set();
 for(const d of deposits)if(sameSurface(d.region,activeRegion)&&unlocked(d.type))want.add(d.type);
 // The goal's own card already lists what it still needs, as "Need 300 silicon".
 // The rail is what you HAVE: a row of pills reading zero for minerals that are
 // not even on this world says nothing and crowds out the ones that do.
 if(goalInfo&&goalInfo.cost){const short=missing(goalInfo.cost);
  for(let i=0;i<short.length;i++)if(short[i]&&reachableRaw(i)>=1)want.add(i);}
 const list=[...want].filter(i=>reachableRaw(i)>=1);
 list.sort((a,b)=>reachableRaw(b)-reachableRaw(a));
 return list.slice(0,6);
}
function renderResRail(){
 let h='';
 for(const i of railMinerals())
  h+='<button class="res-pill" data-m="'+i+'" title="'+names[i]+' in ship storage">'
   +'<i style="background:'+colors[i]+'"></i><span class="res-name">'+names[i]+'</span>'
   +'<b>'+fmt(reachableRaw(i))+'</b><u></u></button>';
 if(ingots>=1)h+='<button class="res-pill" data-m="ingots" title="Aluminum Ingots in ship storage">'
  +'<i style="background:#f6d36a"></i><span class="res-name">Ingots</span><b>'+fmt(ingots)+'</b><u></u></button>';
 const rail=$('res-rail');
 if(rail.innerHTML!==h){rail.innerHTML=h;
  for(const b of rail.querySelectorAll?.('.res-pill')||[])b.onclick=e=>{e.stopPropagation();if(b.dataset.m==='ingots')openStorageAt('ingots');else openSheet('mineral',+b.dataset.m)};}
}
function openStorageAt(key){storageFocus=key;hudPanel='storage';closeHud('storage');sound(360);updateUI()}
// ===========================================================================
// SCAVENGING AND SHIP SALVAGE
//
// One abandoned spacecraft, crashed on Avarra. Sprocket walks its rooms and
// collects the ordinary things its crew left behind, carries them back to his
// own ship, and later sends a crew of salvage bots to take the hull apart.
//
// Everything here is FINITE. Objects never come back, the hull is a fixed list
// of sections, and the metal in it is a fixed amount. It is additive: it keeps
// its own inventories (pack, hold, delivered, lifetime, structural) and never
// touches mineral cargo, planetary storage or the legacy pool.
//
// Why on a planet and not in orbit: every world here is one radius-R sphere
// that movement, the camera and travel are built around. A wreck lying on
// Avarra reuses all of that unchanged; a free-floating location would need a
// second kind of place in every one of those systems.
// ===========================================================================
const SALVAGE_BODY=1;              // Avarra
const SALVAGE_HOME=12;             // the Orbital Base - where collections and salvage are stored
const SALVAGE_REACH=1.35;          // how close Sprocket must be to pick something up
const PACK_CAP=16;                 // scavenging pack, in item-space
const HOLD_LEVELS=[60,100,160,240];// ship hold, in item-space, by upgrade level
const HOLD_UPGRADES=[null,
 {cost:[900,500,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],ingots:8},
 {cost:[0,900,600,300,0,0,0,0,0,0,0,0,0,0,0,0,0],ingots:14},
 {cost:[0,0,0,800,500,300,0,0,0,0,0,0,0,0,0,0,0],ingots:22}];
const SALVAGE_BOTS={count:3,cost:[1200,800,0,400,0,0,0,0,0,0,0,0,0,0,0,0,0],ingots:12};
const DISMANTLE_SECONDS=20*60;     // a crew of three takes the hull apart in twenty minutes
const SALVAGE_SPACE_PER=10;        // ten units of structural salvage fill one item-space

// --- the objects ------------------------------------------------------------
// size is item-space. Each type has its own small low-poly model, built from a
// handful of shared primitives and colours (mat() caches materials by colour).
const SV_CATS=['Books and media','Household and kitchen','Sports and recreation','Toys and hobbies','Technology','Furniture','Artifacts and unusual'];
const SV={};   // id -> {id,name,cat,size,build}
function svType(id,name,cat,size,build){SV[id]={id,name,cat,size,build}}
const sph=(r,c,p,x=0,y=0,z=0,w=8)=>{const m=mesh(new THREE.SphereGeometry(r,w,Math.max(4,w-2)),c,p);m.position.set(x,y,z);return m};
const tor=(r,t,c,p,x=0,y=0,z=0)=>{const m=mesh(new THREE.TorusGeometry(r,t,5,10),c,p);m.position.set(x,y,z);return m};
const svCone=(r,h,c,p,x=0,y=0,z=0,n=8)=>{const m=mesh(new THREE.ConeGeometry(r,h,n),c,p);m.position.set(x,y,z);return m};
// Books and media
svType('hardcover','Hardcover Book',0,1,g=>{box(.34,.1,.26,'#8e3b46',g,0,.05,0);box(.32,.08,.24,'#f3ead2',g,.012,.05,0)});
svType('paperback','Paperback',0,1,g=>{box(.24,.06,.17,'#2f8fbf',g,0,.03,0);box(.22,.045,.155,'#fffaf0',g,.01,.03,0)});
svType('cookbook','Cookbook',0,1,g=>{box(.32,.09,.28,'#e0913a',g,0,.045,0);box(.1,.092,.1,'#fff',g,0,.046,0)});
svType('magazine','Magazine',0,1,g=>{box(.28,.025,.21,'#d94c8c',g,0,.013,0);box(.12,.027,.06,'#ffe66b',g,.04,.014,.05)});
svType('atlas','Atlas',0,1,g=>{box(.42,.07,.32,'#2c6e5a',g,0,.035,0);sph(.07,'#7cc7e8',g,0,.08,0,6)});
svType('vinyl','Vinyl Record',0,1,g=>{cyl(.17,.17,.02,'#1d1d24',g,0,.01,0,14);cyl(.05,.05,.024,'#e8443a',g,0,.012,0,10)});
svType('album','Photo Album',0,1,g=>{box(.36,.08,.3,'#6d4c8f',g,0,.04,0);box(.14,.082,.1,'#f0d9a8',g,0,.041,0)});
// Household and kitchen
svType('pan','Frying Pan',1,1,g=>{cyl(.18,.15,.05,'#3a3f47',g,0,.03,0,12);box(.26,.035,.05,'#3a2a20',g,.3,.05,0)});
svType('pot','Cooking Pot',1,2,g=>{cyl(.17,.17,.2,'#a8b3bd',g,0,.1,0,10);tor(.17,.015,'#8a959f',g,0,.2,0).rotation.x=Math.PI/2;box(.08,.03,.04,'#3a2a20',g,.21,.18,0)});
svType('kettle','Teakettle',1,1,g=>{sph(.14,'#e65a3c',g,0,.13,0);svCone(.05,.12,'#e65a3c',g,.14,.16,0).rotation.z=-1.1;tor(.08,.015,'#2b2b2b',g,0,.27,0)});
svType('plate','Dinner Plate',1,1,g=>{cyl(.15,.12,.025,'#f4f1ea',g,0,.013,0,14);tor(.11,.012,'#5b8fd6',g,0,.026,0).rotation.x=Math.PI/2});
svType('mug','Coffee Mug',1,1,g=>{cyl(.07,.065,.14,'#2f9e8f',g,0,.07,0,10);tor(.045,.014,'#2f9e8f',g,.08,.07,0)});
svType('toaster','Toaster',1,2,g=>{box(.26,.18,.16,'#c9ced4',g,0,.09,0);box(.04,.02,.11,'#2b2b2b',g,-.05,.185,0);box(.04,.02,.11,'#2b2b2b',g,.05,.185,0)});
svType('lamp','Table Lamp',1,2,g=>{cyl(.09,.11,.04,'#7a5a3c',g,0,.02,0);cyl(.018,.018,.32,'#c2a46a',g,0,.18,0);svCone(.15,.16,'#ffe9a6',g,0,.38,0,10)});
svType('clock','Wall Clock',1,1,g=>{cyl(.15,.15,.05,'#f6f2e6',g,0,.15,0,14).rotation.x=Math.PI/2;tor(.15,.02,'#c0392b',g,0,.15,0);box(.012,.1,.01,'#222',g,0,.18,.03)});
svType('plant','Houseplant',1,2,g=>{cyl(.11,.08,.16,'#c76b3e',g,0,.08,0);sph(.16,'#4caf50',g,0,.27,0,7);sph(.1,'#66c96a',g,.08,.36,.03,6)});
svType('cutlery','Cutlery Set',1,1,g=>{box(.24,.02,.03,'#d8dde2',g,0,.01,-.04);box(.24,.02,.03,'#d8dde2',g,0,.01,0);box(.24,.02,.03,'#d8dde2',g,0,.01,.04)});
// Sports and recreation
svType('basketball','Basketball',2,2,g=>{sph(.15,'#e67e22',g,0,.15,0,10);tor(.151,.006,'#2b1b10',g,0,.15,0)});
svType('soccer','Soccer Ball',2,2,g=>{sph(.14,'#f5f5f5',g,0,.14,0,7);sph(.05,'#222',g,0,.27,0,5)});
svType('racket','Tennis Racket',2,2,g=>{tor(.12,.02,'#2d6cdf',g,0,.03,0).rotation.x=Math.PI/2;box(.2,.03,.035,'#2b2b2b',g,.22,.03,0)});
svType('skateboard','Skateboard',2,2,g=>{box(.6,.03,.17,'#e0443a',g,0,.09,0);for(const x of [-.2,.2])for(const z of [-.07,.07])cyl(.035,.035,.03,'#f2d24b',g,x,.035,z,8).rotation.x=Math.PI/2});
svType('dumbbell','Dumbbell',2,2,g=>{cyl(.025,.025,.3,'#9aa3ab',g,0,.06,0).rotation.z=Math.PI/2;for(const x of [-.14,.14])cyl(.07,.07,.06,'#2b2f36',g,x,.06,0,8).rotation.z=Math.PI/2});
svType('fishing','Fishing Rod',2,2,g=>{cyl(.012,.02,.8,'#7a5a3c',g,0,.03,0,6).rotation.z=Math.PI/2;cyl(.04,.04,.04,'#c0392b',g,-.25,.05,0,8)});
// Toys and hobbies
svType('teddy','Teddy Bear',3,2,g=>{sph(.12,'#b07d4f',g,0,.12,0);sph(.08,'#b07d4f',g,0,.27,0);sph(.03,'#b07d4f',g,-.06,.33,0,5);sph(.03,'#b07d4f',g,.06,.33,0,5);sph(.02,'#3a2416',g,0,.27,.075,5)});
svType('duck','Rubber Duck',3,1,g=>{sph(.08,'#ffd23f',g,0,.07,0);sph(.05,'#ffd23f',g,.05,.15,0);svCone(.025,.05,'#ff8c1a',g,.11,.15,0,6).rotation.z=-Math.PI/2});
svType('boardgame','Board Game',3,2,g=>{box(.42,.06,.42,'#3f7fd9',g,0,.03,0);box(.2,.062,.2,'#f1c40f',g,0,.031,0)});
svType('puzzlecube','Puzzle Cube',3,1,g=>{box(.13,.13,.13,'#e74c3c',g,0,.065,0);box(.131,.04,.131,'#2ecc71',g,0,.11,0);box(.131,.04,.131,'#3498db',g,0,.02,0)});
svType('toyrobot','Toy Robot',3,1,g=>{box(.12,.14,.08,'#9b59b6',g,0,.1,0);box(.09,.08,.07,'#bfa2d6',g,0,.21,0);cyl(.008,.008,.06,'#333',g,0,.28,0,4)});
svType('guitar','Guitar',3,4,g=>{sph(.16,'#c97b3a',g,-.12,.06,0,8).scale.y=.35;sph(.12,'#c97b3a',g,.08,.06,0,8).scale.y=.35;box(.42,.03,.06,'#5a3a22',g,.36,.06,0)});
svType('drum','Hand Drum',3,2,g=>{cyl(.14,.14,.18,'#d35400',g,0,.09,0,10);cyl(.141,.141,.02,'#f3e2c0',g,0,.185,0,10)});
svType('paints','Paint Set',3,1,g=>{box(.3,.03,.18,'#f4f1ea',g,0,.015,0);['#e74c3c','#3498db','#f1c40f','#2ecc71'].forEach((c,k)=>cyl(.025,.025,.02,c,g,-.1+k*.065,.035,0,6))});
// Technology
svType('radio','Radio',4,2,g=>{box(.3,.18,.12,'#a0522d',g,0,.09,0);cyl(.05,.05,.02,'#2b2b2b',g,-.06,.1,.06,10).rotation.x=Math.PI/2;cyl(.006,.006,.25,'#ccc',g,.1,.28,0,4)});
svType('tv','Television',4,4,g=>{box(.46,.32,.24,'#4a4f57',g,0,.2,0);box(.36,.24,.01,'#6fd3e8',g,0,.21,.122)});
svType('laptop','Laptop',4,2,g=>{box(.32,.02,.22,'#b8c0c8',g,0,.01,0);const s=box(.32,.2,.015,'#b8c0c8',g,0,.1,-.11);s.rotation.x=-.25;box(.28,.16,.004,'#3a8fd6',g,0,.1,-.1).rotation.x=-.25});
svType('telescope','Telescope',4,4,g=>{for(const a of [0,2.1,4.2]){const l=cyl(.01,.01,.36,'#3b3b3b',g,Math.cos(a)*.08,.17,Math.sin(a)*.08,4);l.rotation.set(Math.sin(a)*.25,0,-Math.cos(a)*.25)}cyl(.045,.06,.5,'#f0f0f0',g,0,.4,0,10).rotation.z=1.1});
svType('fan','Desk Fan',4,2,g=>{cyl(.08,.09,.03,'#2b2f36',g,0,.015,0);cyl(.015,.015,.2,'#2b2f36',g,0,.11,0);tor(.12,.012,'#7fb2d9',g,0,.25,0)});
svType('headphones','Headphones',4,1,g=>{tor(.1,.014,'#222',g,0,.1,0);for(const x of [-.1,.1])cyl(.045,.045,.04,'#e74c3c',g,x,.04,0,10).rotation.z=Math.PI/2});
svType('toolbox','Toolbox',4,2,g=>{box(.36,.16,.17,'#c0392b',g,0,.08,0);box(.2,.03,.03,'#2b2b2b',g,0,.19,0)});
svType('wrench','Wrench',4,1,g=>{box(.3,.025,.045,'#9aa3ab',g,0,.013,0);tor(.04,.015,'#9aa3ab',g,.17,.013,0).rotation.x=Math.PI/2});
// Furniture
svType('stool','Stool',5,4,g=>{cyl(.15,.15,.05,'#e67e22',g,0,.42,0,10);for(const a of [0,2.1,4.2])cyl(.015,.015,.4,'#555',g,Math.cos(a)*.1,.2,Math.sin(a)*.1,4)});
svType('armchair','Armchair',5,6,g=>{box(.5,.18,.46,'#3f7fd9',g,0,.15,0);box(.5,.36,.1,'#3f7fd9',g,0,.36,-.18);box(.08,.24,.46,'#335fae',g,-.25,.25,0);box(.08,.24,.46,'#335fae',g,.25,.25,0)});
svType('sidetable','Side Table',5,4,g=>{cyl(.18,.18,.04,'#8b5a2b',g,0,.42,0,10);cyl(.03,.05,.4,'#6d4421',g,0,.2,0,6)});
svType('rug','Rolled Rug',5,4,g=>{cyl(.08,.08,.6,'#a83f5a',g,0,.08,0,8).rotation.z=Math.PI/2;tor(.081,.01,'#f1c40f',g,.15,.08,0).rotation.y=Math.PI/2});
// Artifacts and unusual
svType('globe','Desk Globe',6,2,g=>{cyl(.07,.09,.04,'#5a3a22',g,0,.02,0);sph(.14,'#2f86c9',g,0,.2,0,8);sph(.07,'#3fae5a',g,.05,.24,.08,5)});
svType('snowglobe','Snow Globe',6,1,g=>{cyl(.07,.08,.05,'#6d4421',g,0,.025,0);sph(.08,'#d6f1ff',g,0,.12,0,8).material=mat('#d6f1ff')});
svType('fossil','Alien Fossil',6,2,g=>{box(.3,.08,.22,'#c9b38a',g,0,.04,0);tor(.06,.015,'#f3ead2',g,-.03,.085,0).rotation.x=Math.PI/2;tor(.035,.012,'#f3ead2',g,.06,.085,.02).rotation.x=Math.PI/2});
svType('shipbottle','Ship in a Bottle',6,1,g=>{cyl(.07,.07,.3,'#bfe6d8',g,0,.07,0,8).rotation.z=Math.PI/2;box(.12,.04,.04,'#7a4a24',g,0,.06,0);box(.01,.07,.05,'#fff',g,0,.1,0)});
svType('idol','Strange Idol',6,1,g=>{svCone(.08,.2,'#8e44ad',g,0,.1,0,5);sph(.05,'#f1c40f',g,0,.22,0,5)});
svType('musicbox','Music Box',6,1,g=>{box(.2,.12,.14,'#b5651d',g,0,.06,0);box(.21,.02,.15,'#f1c40f',g,0,.125,0)});
svType('crystalskull','Crystal Skull',6,1,g=>{sph(.09,'#9fe3f5',g,0,.1,0,7);box(.1,.05,.08,'#9fe3f5',g,0,.04,.02)});

// --- the wreck ----------------------------------------------------------------
// Layout coordinates in metres on the deck: x runs stern (-) to nose (+), z
// across. Hull x in [-7.5,7.5], z in [-4.5,4.5]; a corridor down the middle
// (|z|<1.2) with three rooms either side, each with a door onto it.
const SV_ROOMS=[
 {id:'cargo',name:'Cargo hold',x:[-7.5,-2.5],z:[1.2,4.5],floor:'#5b6670'},
 {id:'quarters',name:'Crew quarters',x:[-2.5,2.5],z:[1.2,4.5],floor:'#6c5a7a'},
 {id:'library',name:'Library',x:[2.5,7.5],z:[1.2,4.5],floor:'#7a5a3c'},
 {id:'galley',name:'Galley',x:[-7.5,-2.5],z:[-4.5,-1.2],floor:'#8a8f7a'},
 {id:'rec',name:'Recreation room',x:[-2.5,2.5],z:[-4.5,-1.2],floor:'#3f6f8f'},
 {id:'engineering',name:'Engineering',x:[2.5,7.5],z:[-4.5,-1.2],floor:'#5a5a5a'}];
// Every object aboard, by index. Index-stable: a save stores which indices are
// gone, so this list may only ever be APPENDED to.
const SV_ITEMS=[
 // cargo hold
 ['toolbox','cargo',-6.6,3.6],['wrench','cargo',-6.2,3.9],['wrench','cargo',-5.6,3.7],['rug','cargo',-4.4,3.8],['skateboard','cargo',-3.4,3.7],
 ['boardgame','cargo',-6.6,2.1],['tv','cargo',-5.2,2.0],['stool','cargo',-3.3,2.2],['fishing','cargo',-4.6,2.7],
 // crew quarters
 ['teddy','quarters',-1.8,3.9],['album','quarters',-1.0,3.9],['paperback','quarters',-.3,4.0],['paperback','quarters',.2,4.0],['clock','quarters',1.0,4.0],
 ['headphones','quarters',1.8,3.8],['lamp','quarters',1.9,2.1],['sidetable','quarters',-1.9,2.1],['magazine','quarters',.4,2.3],['duck','quarters',-.6,2.0],
 // library
 ['hardcover','library',3.1,4.0],['hardcover','library',3.6,4.0],['hardcover','library',4.1,4.0],['atlas','library',4.8,4.0],['cookbook','library',5.4,4.0],
 ['magazine','library',6.0,4.0],['vinyl','library',6.7,3.8],['globe','library',6.7,2.2],['armchair','library',4.0,2.2],['paperback','library',5.3,2.3],['snowglobe','library',5.9,2.0],
 // galley
 ['pan','galley',-6.6,-3.8],['pot','galley',-6.0,-3.9],['kettle','galley',-5.3,-3.9],['toaster','galley',-4.6,-3.9],['mug','galley',-3.9,-3.8],['mug','galley',-3.5,-3.8],
 ['plate','galley',-6.5,-2.1],['plate','galley',-6.1,-2.1],['plate','galley',-5.7,-2.1],['cutlery','galley',-4.8,-2.0],['plant','galley',-3.2,-2.1],['cookbook','galley',-4.0,-2.6],
 // recreation room
 ['basketball','rec',-1.8,-3.9],['soccer','rec',-1.2,-3.9],['racket','rec',-.5,-3.9],['dumbbell','rec',.3,-3.9],['dumbbell','rec',.8,-3.9],['guitar','rec',1.6,-3.6],
 ['puzzlecube','rec',-1.9,-2.0],['boardgame','rec',-1.0,-2.1],['drum','rec',.1,-2.2],['paints','rec',1.0,-2.0],['toyrobot','rec',1.8,-2.0],['basketball','rec',-.4,-2.8],
 // engineering
 ['radio','engineering',3.2,-3.9],['laptop','engineering',4.0,-3.9],['fan','engineering',4.8,-3.9],['telescope','engineering',6.6,-3.6],['toolbox','engineering',5.6,-3.9],
 ['fossil','engineering',3.3,-2.1],['shipbottle','engineering',4.3,-2.1],['idol','engineering',5.3,-2.0],['musicbox','engineering',6.2,-2.1],['crystalskull','engineering',6.8,-2.0],['wrench','engineering',4.8,-2.8]];
// The hull comes apart in this order: what sticks out first, the skin next,
// then the rooms, the deck last. Metal and machinery are fixed per section, so
// the whole wreck holds exactly SV_TOTAL and no more.
const SV_SECTIONS=[
 {id:'fins',name:'Tail fins',metal:60,mach:0},{id:'engines',name:'Engines',metal:40,mach:120},
 {id:'nose',name:'Nose cone',metal:80,mach:20},{id:'hull-n',name:'Port hull',metal:110,mach:0},
 {id:'hull-s',name:'Starboard hull',metal:110,mach:0},{id:'hull-ends',name:'Bulkheads',metal:70,mach:10},
 {id:'cargo',name:'Cargo hold',metal:50,mach:20},{id:'quarters',name:'Crew quarters',metal:40,mach:10},
 {id:'library',name:'Library',metal:40,mach:10},{id:'galley',name:'Galley',metal:40,mach:20},
 {id:'rec',name:'Recreation room',metal:40,mach:10},{id:'engineering',name:'Engineering',metal:50,mach:60},
 {id:'deck',name:'Deck plating',metal:120,mach:0}];
const SV_TOTAL=SV_SECTIONS.reduce((a,s)=>({metal:a.metal+s.metal,mach:a.mach+s.mach}),{metal:0,mach:0});

// --- state (everything here is saved) ----------------------------------------
const svEmpty=()=>({});
let salvage=null;
function salvageFresh(){return {
 id:'avarra-derelict-1',found:false,taken:SV_ITEMS.map(()=>0),
 pack:svEmpty(),hold:svEmpty(),delivered:svEmpty(),lifetime:svEmpty(),
 holdLevel:0,
 bots:'none',            // none | aboard | deployed | waiting (finished, by the bundles)
 startedAt:0,            // when dismantling began; 0 = not started
 lost:0,                 // objects left aboard when dismantling began
 loaded:{metal:0,mach:0},        // taken off the bundles into the ship so far
 holdSalvage:{metal:0,mach:0},   // structural salvage aboard the ship now
 deliveredSalvage:{metal:0,mach:0}, // delivered home: available for orbital construction
 notified:false,cleared:false}}
salvage=salvageFresh();
let svWreck=null;   // meshes, blockers and positions; rebuilt every session, never saved

// --- derived, never stored twice ---------------------------------------------
const svItemsLeft=()=>salvage.taken.reduce((a,t)=>a+(t?0:1),0);
const svSpace=bag=>Object.entries(bag).reduce((a,[id,n])=>a+(SV[id]?SV[id].size*n:0),0);
const svSalvageSpace=s=>Math.ceil((s.metal+s.mach)/SALVAGE_SPACE_PER);
const holdCap=()=>HOLD_LEVELS[Math.min(salvage.holdLevel,HOLD_LEVELS.length-1)];
const holdUsed=()=>svSpace(salvage.hold)+svSalvageSpace(salvage.holdSalvage);
const holdFree=()=>Math.max(0,holdCap()-holdUsed());
const packUsed=()=>svSpace(salvage.pack);
function svProgress(now=Date.now()){
 if(!salvage.startedAt)return 0;
 return Math.min(1,Math.max(0,(now-salvage.startedAt)/1000/DISMANTLE_SECONDS));
}
// Sections are removed one after another as the crew works through them, each
// in proportion to how much metal it holds.
function svSectionsDone(p=svProgress()){
 const total=SV_TOTAL.metal+SV_TOTAL.mach;let acc=0,n=0;
 for(const s of SV_SECTIONS){acc+=s.metal+s.mach;if(acc/total<=p+1e-9)n++;else break}
 return n;
}
function svRecovered(p=svProgress()){
 const n=svSectionsDone(p),out={metal:0,mach:0};
 for(let i=0;i<n;i++){out.metal+=SV_SECTIONS[i].metal;out.mach+=SV_SECTIONS[i].mach}
 return out;
}
// What is floating in bundles beside the wreck: recovered, not yet loaded.
function svFloating(){const r=svRecovered();return {metal:Math.max(0,r.metal-salvage.loaded.metal),mach:Math.max(0,r.mach-salvage.loaded.mach)}}
const svComplete=()=>salvage.startedAt>0&&svSectionsDone()>=SV_SECTIONS.length;
const svBeacon=()=>svComplete()&&!salvage.cleared;

// --- building the wreck -------------------------------------------------------
function svPlace(o,n,yaw=0,lift=0){
 o.position.copy(ground(n,lift,SALVAGE_BODY));
 const x=new THREE.Vector3(1,0,0).projectOnPlane(n).normalize(),z=new THREE.Vector3().crossVectors(x,n);
 o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,n,z));
 if(yaw)o.rotateY(yaw);
 return o;
}
// Layout (x,z) to a point on Avarra. z is flipped so a mesh's own +z matches.
const svN=(x,z)=>offsetNormal(svWreck.c,x,-z);
function svPiece(section,x,z,yaw=0,lift=0){
 const g=new THREE.Group();svPlace(g,svN(x,z),yaw,lift);
 worlds[SALVAGE_BODY].details.add(g);
 (svWreck.sections[section]||(svWreck.sections[section]=[])).push(g);
 return g;
}
// A straight wall from (x0,z0) to (x1,z1): panels for the eye, a chain of
// blockers for the feet. Gaps are doors.
function svWall(section,x0,z0,x1,z1,colour,h=1.05,gaps=[]){
 const len=Math.hypot(x1-x0,z1-z0),steps=Math.max(1,Math.round(len/0.9)),yaw=Math.atan2(-(z1-z0),x1-x0);
 const inGap=t=>gaps.some(([a,b])=>t>=a&&t<=b);
 for(let k=0;k<steps;k++){
  const t=(k+.5)/steps;if(inGap(t*len))continue;
  const g=svPiece(section,x0+(x1-x0)*t,z0+(z1-z0)*t,yaw);
  box(len/steps+.06,h,.22,colour,g,0,h/2,0);
  box(len/steps+.06,.08,.26,'#e9eef2',g,0,h+.02,0);
 }
 const bsteps=Math.max(1,Math.round(len/0.5));
 for(let k=0;k<=bsteps;k++){
  const t=k/bsteps;if(inGap(t*len))continue;
  const b={n:svN(x0+(x1-x0)*t,z0+(z1-z0)*t),r:.3,region:SALVAGE_BODY,salvage:section};
  blockers.push(b);(svWreck.blocks[section]||(svWreck.blocks[section]=[])).push(b);
 }
}
// Somewhere flat and open on Avarra, clear of fields, pads and the landing.
function svFindSite(){
 const L=regions[SALVAGE_BODY].landing;
 let best=null,bestScore=-1;
 for(const away of [14,16,19,22,25,28,31,34,38])for(let a=0;a<24;a++){
  const ang=a*Math.PI/12,c=offsetNormal(L,Math.cos(ang)*away,Math.sin(ang)*away);
  // Measured from the wreck's own outline, not its centre: a pad or a find
  // can sit close by, just not under it.
  const marks=[...cargoPads.filter(p=>p.body===SALVAGE_BODY).map(p=>[p.n,3.4]),
   ...(discoveries||[]).filter(d=>regionIndex(d.n)===SALVAGE_BODY).map(d=>[d.n,2.5]),
   ...(caches||[]).filter(k=>regionIndex(k.n)===SALVAGE_BODY).map(k=>[k.n,2.5])];
  let ok=true,h0=surfaceFor(c,SALVAGE_BODY),tilt=0;
  for(let x=-9;x<=9&&ok;x+=1.5)for(let z=-6;z<=6&&ok;z+=1.5){
   const n=offsetNormal(c,x,-z);
   if(!canStand(n,SALVAGE_BODY)){ok=false;break}
   if(deposits.some(d=>d.region===SALVAGE_BODY&&distance(d.n,n)<2.2)){ok=false;break}
   if(marks.some(([m,r])=>distance(m,n)<r)){ok=false;break}
   tilt=Math.max(tilt,Math.abs(surfaceFor(n,SALVAGE_BODY)-h0));
  }
  if(!ok)continue;
  const score=10-tilt-away*.05;
  if(score>bestScore){bestScore=score;best=c}
 }
 return best;
}
function buildSalvage(){
 const c=svFindSite();
 if(!c){console.warn('Salvage: no open ground on Avarra for the derelict');return}
 svWreck={c,sections:{},blocks:{},items:[],bots:[],bundles:[],beacon:null,shownDone:-1};
 clearScatterUnder(c,11);
 const hull='#d9e1e8',stripe='#e8553a',inner='#b9c4cf';
 // Deck, room by room (the floor tiles go last).
 for(const r of SV_ROOMS)for(let x=r.x[0]+.5;x<r.x[1];x+=1)for(let z=r.z[0]+.45;z<r.z[1];z+=.9){
  const g=svPiece('deck',x,z);box(1.02,.06,.92,r.floor,g,0,.03,0);
 }
 for(let x=-7;x<7.5;x+=1){const g=svPiece('deck',x,0);box(1.02,.06,2.42,'#46525c',g,0,.03,0);box(1.02,.065,.12,'#ffd23f',g,0,.035,0)}
 // Outer hull: two long sides, two bulkheads. The stern bulkhead has the hatch.
 svWall('hull-n',-7.5,4.5,7.5,4.5,hull,1.25);svWall('hull-s',-7.5,-4.5,7.5,-4.5,hull,1.25);
 svWall('hull-ends',7.5,-4.5,7.5,4.5,hull,1.25);svWall('hull-ends',-7.5,-4.5,-7.5,4.5,hull,1.25,[[3.3,5.7]]);
 for(let x=-6.5;x<7.5;x+=2){box(1.2,.16,.05,stripe,svPiece('hull-n',x,4.62),0,.75,0);box(1.2,.16,.05,stripe,svPiece('hull-s',x,-4.62),0,.75,0)}
 // Rooms: dividers and corridor walls with a door each.
 for(const r of SV_ROOMS){
  const side=r.z[0]>0?1:-1,zc=side*1.2,door=[[(r.x[1]-r.x[0])/2-.95,(r.x[1]-r.x[0])/2+.95]];
  svWall(r.id,r.x[0],zc,r.x[1],zc,inner,1.0,door);
 }
 for(const x of [-2.5,2.5])for(const side of [1,-1]){const id=SV_ROOMS.find(r=>r.x[0]===x&&r.z[0]*side>0).id;svWall(id,x,side*1.2,x,side*4.5,inner,1.0)}
 // Fixtures: shelves, bunks, tables, stoves, consoles - the places things sit.
 const shelf=(id,x,z,w)=>{const g=svPiece(id,x,z);box(w,.06,.5,'#8b6a4a',g,0,.02,0);box(w,.5,.06,'#7a5a3c',g,0,.25,-.24)};
 shelf('cargo',-5,3.9,4.6);shelf('quarters',0,4.0,4.4);shelf('library',5,4.0,4.6);
 shelf('galley',-5,-3.9,4.6);shelf('rec',0,-3.9,4.4);shelf('engineering',5,-3.9,4.6);
 {const g=svPiece('quarters',0,2.2);box(1.6,.3,.7,'#5a7fb5',g,0,.15,0);box(.4,.12,.6,'#f4f1ea',g,-.55,.33,0)}
 for(const [x,z] of [[-6.3,2.0],[-3.9,2.0]]){const g=svPiece('cargo',x,z);box(.9,.7,.9,'#a07a4a',g,0,.35,0);box(.92,.08,.92,'#7a5a3c',g,0,.55,0)}
 {const g=svPiece('galley',-5.2,-2.0);box(2.4,.4,.7,'#c9ced4',g,0,.2,0)}
 {const g=svPiece('engineering',5,-2.1);box(4.2,.35,.6,'#3a4450',g,0,.17,0);for(let k=0;k<5;k++)box(.2,.06,.2,['#2ecc71','#f1c40f','#e74c3c','#3498db','#9b59b6'][k],g,-1.6+k*.8,.38,0)}
 {const g=svPiece('rec',0,-2.6);cyl(.5,.5,.05,'#2e8b57',g,0,.3,0,12);cyl(.06,.06,.3,'#555',g,0,.15,0,6)}
 // Outside: nose, engines, fins - all detachable.
 {const g=svPiece('nose',9.2,0,0,.9);const n=svCone(2.4,3.6,hull,g,0,0,0,8);n.rotation.z=-Math.PI/2;cyl(2.45,2.45,.25,stripe,g,-1.7,0,0,8).rotation.z=Math.PI/2}
 for(const z of [2.6,-2.6]){const g=svPiece('engines',-8.6,z,0,.75);const e=cyl(.75,1.0,1.8,'#6c7a86',g,0,0,0,10);e.rotation.z=Math.PI/2;cyl(.6,.6,.1,'#ff8c42',g,-.95,0,0,10).rotation.z=Math.PI/2}
 for(const z of [5.4,-5.4]){const g=svPiece('fins',-6,z);const f=box(3,.25,1.6,stripe,g,0,.35,0);f.rotation.x=z>0?-.35:.35}
 {const g=svPiece('fins',-7,0);box(2.2,1.8,.22,stripe,g,0,1.1,0)}
 // Blockers outside the hull for the solid bits, so nobody walks through an engine.
 for(const [sec,x,z,r] of [['nose',8.6,0,1.6],['nose',10,0,1.0],['engines',-8.6,2.6,.95],['engines',-8.6,-2.6,.95],['fins',-6,5.5,.8],['fins',-5,5.4,.6],['fins',-6,-5.5,.8],['fins',-5,-5.4,.6]]){
  const b={n:svN(x,z),r,region:SALVAGE_BODY,salvage:sec};blockers.push(b);(svWreck.blocks[sec]||(svWreck.blocks[sec]=[])).push(b);
 }
 // The objects.
 SV_ITEMS.forEach(([type,room,x,z],i)=>{
  const g=svPiece('items',x,z,(i*1.7)%(Math.PI*2),.06);
  SV[type].build(g);g.scale.setScalar(1.35);
  svWreck.items[i]={g,n:svN(x,z),type,room};
 });
 // The beacon and the bundle berth sit off the starboard side.
 svWreck.berth=svN(0,-8.5);
 rebuildRoutes(SALVAGE_BODY);
}
// Make the meshes agree with the saved state: taken objects gone, removed
// sections gone (and their walls no longer block), bundles and beacon shown.
function syncSalvageScene(){
 if(!svWreck)return;
 salvage.taken.forEach((t,i)=>{const it=svWreck.items[i];if(it)it.g.visible=!t&&!salvage.startedAt});
 const done=svSectionsDone();
 if(done!==svWreck.shownDone){
  SV_SECTIONS.forEach((s,k)=>{
   const gone=k<done;
   for(const g of svWreck.sections[s.id]||[])g.visible=!gone;
   for(const b of svWreck.blocks[s.id]||[]){
    const at=blockers.indexOf(b);
    if(gone&&at>=0)blockers.splice(at,1);else if(!gone&&at<0)blockers.push(b);
   }
  });
  if(svWreck.shownDone>=0)rebuildRoutes(SALVAGE_BODY);
  svWreck.shownDone=done;
 }
}

// --- collecting ---------------------------------------------------------------
function svNearItem(){
 if(!svWreck||flight||activeRegion!==SALVAGE_BODY||salvage.startedAt)return null;
 let best=null,bd=SALVAGE_REACH;
 svWreck.items.forEach((it,i)=>{if(salvage.taken[i])return;const d=distance(player.n,it.n);if(d<bd){bd=d;best=i}});
 return best;
}
function svAdd(bag,id,n){bag[id]=(bag[id]||0)+n;if(bag[id]<=0)delete bag[id]}
function collectItem(i){
 if(i==null||salvage.taken[i]||salvage.startedAt)return false;
 const type=SV_ITEMS[i][0],t=SV[type];
 if(packUsed()+t.size>PACK_CAP){toast('Pack full ('+packUsed()+'/'+PACK_CAP+') · carry it back to your ship to unload');sound(220,.2);return true}
 salvage.taken[i]=1;svAdd(salvage.pack,type,1);svAdd(salvage.lifetime,type,1);
 if(svWreck&&svWreck.items[i]){burst(ground(svWreck.items[i].n,.4,SALVAGE_BODY),'#ffe9a6',8);svWreck.items[i].g.visible=false}
 toast('Collected '+t.name+' · pack '+packUsed()+'/'+PACK_CAP);sound(700,.12);
 saveGame();updateUI();
 return true;
}
// Into the ship at the landing, as far as the hold has room.
function unloadPack(){
 if(!nearBase())return false;
 let moved=0;
 for(const [id,n] of Object.entries(salvage.pack)){
  const fit=Math.min(n,Math.floor(holdFree()/SV[id].size));
  if(fit>0){svAdd(salvage.pack,id,-fit);svAdd(salvage.hold,id,fit);moved+=fit}
 }
 if(moved){toast('Stowed '+moved+' object'+(moved>1?'s':'')+' into the ship · hold '+holdUsed()+'/'+holdCap());sound(560,.2)}
 else if(packUsed())toast('Ship hold full · '+holdUsed()+'/'+holdCap()+' \u00b7 unload it at the Orbital Base, or fit a cargo pod there');
 return moved>0;
}
// The Orbital Base is home: the hold empties at its unloading point.
function deliverHold(){
 const f=stNear();if(activeRegion!==SALVAGE_HOME||!f||f.id!=='unload')return false;
 const objs=Object.values(salvage.hold).reduce((a,b)=>a+b,0),sal=salvage.holdSalvage.metal+salvage.holdSalvage.mach;
 if(!objs&&!sal)return false;
 for(const [id,n] of Object.entries(salvage.hold))svAdd(salvage.delivered,id,n);
 salvage.hold={};
 salvage.deliveredSalvage.metal+=salvage.holdSalvage.metal;salvage.deliveredSalvage.mach+=salvage.holdSalvage.mach;
 salvage.holdSalvage={metal:0,mach:0};
 toast('Unloaded into orbital storage'+(objs?' · '+objs+' object'+(objs>1?'s':''):'')+(sal?' · '+fmt(sal)+' structural salvage':''));sound(620,.3);
 svCheckCleared();
 return true;
}
let svUnloadPause=0;
function tickSalvage(dt){
 if(!svWreck)return;
 if(!salvage.found&&activeRegion===SALVAGE_BODY&&!flight&&distance(player.n,svWreck.c)<20){
  salvage.found=true;toast('An abandoned spacecraft · walk in through the stern hatch and see what was left aboard');sound(500,.4);saveGame();
 }
 // Unload and deliver by standing at the ship, the way minerals bank.
 svUnloadPause=Math.max(0,svUnloadPause-dt);
 if(nearBase()&&!flight){
  let changed=false;
  if(packUsed()&&!svUnloadPause){changed=unloadPack();if(packUsed())svUnloadPause=6}   // a full hold warns every few seconds, not every frame
  if(changed)saveGame();
 }
 if(salvage.bots==='deployed'&&svComplete())salvage.bots='waiting';
 // The completion notice, once per operation.
 if(svComplete()&&!salvage.notified){
  salvage.notified=true;
  toast('Salvage ready · the bots have finished the wreck on Avarra · its beacon is lit');sound(760,.5);saveGame();
 }
 syncSalvageScene();syncStation();
 animateSalvage(dt);animateStation(dt);
}

// --- salvage bots and dismantling -----------------------------------------------
// Built at the orbital workshop, from materials anywhere in the network.
const atStationWorkshop=()=>{const f=stNear();return !!f&&(f.id==='workshop'||f.id==='bay')};
function buySalvageBots(){
 if(!atStationWorkshop()||salvage.bots!=='none')return;
 if(ingots<SALVAGE_BOTS.ingots){toast('Needs '+SALVAGE_BOTS.ingots+' aluminum ingots');return}
 if(!canPayNetwork(SALVAGE_BOTS.cost,ORBITAL)){toast('Still needs '+bill(missingNetwork(SALVAGE_BOTS.cost,ORBITAL)));return}
 payNetwork(SALVAGE_BOTS.cost,ORBITAL,'Salvage bots');
 ingots-=SALVAGE_BOTS.ingots;
 salvage.bots='aboard';
 toast('Salvage bot crew assembled \u00b7 three bots aboard your ship \u00b7 take them to the wreck');sound(650,.3);
 saveGame();updateUI();
}
const svAtWreck=()=>svWreck&&activeRegion===SALVAGE_BODY&&!flight&&distance(player.n,svWreck.c)<13;
function startDismantling(){
 if(salvage.startedAt||salvage.bots!=='aboard'||!svAtWreck())return;
 salvage.lost=svItemsLeft();
 salvage.startedAt=Date.now();salvage.bots='deployed';salvage.notified=false;
 toast('Dismantling begins'+(salvage.lost?' · '+salvage.lost+' objects were left aboard':'')+' · the bots work on their own, even while you are away');
 sound(420,.4);saveGame();closeSheet();updateUI();
}
function loadSalvage(){
 if(!svWreck||activeRegion!==SALVAGE_BODY||flight||distance(player.n,svWreck.berth)>6)return;
 const f=svFloating();
 let room=holdFree()*SALVAGE_SPACE_PER;
 const take={metal:0,mach:0};
 for(const k of ['mach','metal']){const n=Math.min(f[k],room);take[k]=n;room-=n}
 // One transaction, then one save: a crash between them cannot load twice.
 salvage.loaded.metal+=take.metal;salvage.loaded.mach+=take.mach;
 salvage.holdSalvage.metal+=take.metal;salvage.holdSalvage.mach+=take.mach;
 if(svComplete()&&salvage.bots!=='none'&&salvage.bots!=='aboard')salvage.bots='aboard';
 const left=svFloating(),got=take.metal+take.mach;
 toast(got?'Loaded '+fmt(got)+' salvage · hold '+holdUsed()+'/'+holdCap()+(left.metal+left.mach?' · '+fmt(left.metal+left.mach)+' still waiting':' · all of it'):'Ship hold full \u00b7 unload it at the Orbital Base first');
 sound(got?600:220,.25);svCheckCleared();saveGame();updateUI();
}
function svCheckCleared(){
 const f=svFloating();
 if(svComplete()&&!f.metal&&!f.mach&&!salvage.cleared){salvage.cleared=true;if(salvage.bots!=='none')salvage.bots='aboard';toast('The wreck site on Avarra is cleared');}
}

// --- what moves: bots, bundles, beacon ------------------------------------------
function svBot(){
 const g=new THREE.Group();
 box(.42,.3,.36,'#ffb627',g,0,.32,0);sph(.16,'#7fd6f2',g,0,.52,0,8);
 for(const z of [-.2,.2])cyl(.1,.1,.08,'#2b2f36',g,0,.12,z,10).rotation.x=Math.PI/2;
 const arm=box(.32,.06,.06,'#c0392b',g,.3,.36,0);
 g.scale.setScalar(1.3);g.userData.arm=arm;
 return g;
}
function animateSalvage(dt){
 if(!svWreck||activeRegion!==SALVAGE_BODY)return;
 const t=performance.now()/1000;
 // Bots: out while there is work, waiting by the bundles after.
 const want=salvage.bots==='deployed'||salvage.bots==='waiting'?SALVAGE_BOTS.count:0;
 while(svWreck.bots.length<want){const g=svBot();worlds[SALVAGE_BODY].details.add(g);svWreck.bots.push({g,phase:svWreck.bots.length*2.1})}
 while(svWreck.bots.length>want){const b=svWreck.bots.pop();b.g.removeFromParent()}
 const done=svSectionsDone(),next=SV_SECTIONS[done];
 svWreck.bots.forEach((b,k)=>{
  let x,z;
  if(next&&!svComplete()){
   const hot=next.id==='nose'?[8,0]:next.id==='engines'?[-8,k%2?2.6:-2.6]:next.id==='fins'?[-6,k%2?5:-5]:next.id==='hull-n'?[-5+k*5,4.2]:next.id==='hull-s'?[-5+k*5,-4.2]:next.id==='hull-ends'?[k%2?7:-7,-3+k*3]:next.id==='deck'?[-5+k*5,0]:(()=>{const r=SV_ROOMS.find(r=>r.id===next.id);return r?[(r.x[0]+r.x[1])/2+(k-1)*1.4,(r.z[0]+r.z[1])/2]:[0,0]})();
   x=hot[0]+Math.sin(t*.8+b.phase)*.6;z=hot[1]+Math.cos(t*.7+b.phase)*.5;
   if(Math.random()<dt*4)burst(ground(svN(x,z),.9,SALVAGE_BODY),'#ffd27a',2);
  }else{x=-2+k*2;z=-7.2+Math.sin(t+b.phase)*.2}
  svPlace(b.g,svN(x,z),t*.6+b.phase,0);
  b.g.userData.arm.rotation.z=Math.sin(t*9+b.phase)*.4;
 });
 // Bundles: one per 120 units still floating, up to eight, bobbing on tethers.
 const f=svFloating(),count=Math.min(8,Math.ceil((f.metal+f.mach)/120));
 while(svWreck.bundles.length<count){
  const g=new THREE.Group(),k=svWreck.bundles.length;
  box(.9,.7,.9,k%3===1?'#7a8fa6':'#a3b1bf',g,0,0,0);box(.94,.12,.94,'#ffb627',g,0,0,0);box(.12,.74,.94,'#ffb627',g,0,0,0);
  const tether=cyl(.02,.02,1.6,'#e9eef2',g,0,-1.15,0,4);tether.userData.t=1;
  worlds[SALVAGE_BODY].details.add(g);svWreck.bundles.push({g,k});
 }
 while(svWreck.bundles.length>count){svWreck.bundles.pop().g.removeFromParent()}
 svWreck.bundles.forEach(b=>svPlace(b.g,svN(-3.5+(b.k%4)*2.3,-8.8-Math.floor(b.k/4)*1.8),b.k*.7,2+Math.sin(t*1.3+b.k)*.18));
 // Beacon: lit from completion until the site is cleared.
 if(svBeacon()&&!svWreck.beacon){
  const g=new THREE.Group();cyl(.08,.12,2.6,'#e9eef2',g,0,1.3,0,6);
  const lamp=sph(.28,'#ff3b30',g,0,2.75,0,8);g.userData.lamp=lamp;
  svPlace(g,svN(-6.5,-8.6));worlds[SALVAGE_BODY].details.add(g);svWreck.beacon=g;
 }
 if(!svBeacon()&&svWreck.beacon){svWreck.beacon.removeFromParent();svWreck.beacon=null}
 if(svWreck.beacon){const on=Math.sin(t*5)>0;svWreck.beacon.userData.lamp.material=mat(on?'#ff3b30':'#5a1a16');svWreck.beacon.userData.lamp.scale.setScalar(on?1.15:.9)}
}

// --- prompts, travel, panels ------------------------------------------------------
// The contextual action, on the same button supply caches use.
function salvagePrompt(){
 {const sp=stationPrompt();if(sp)return sp}
 const i=svNearItem();
 if(i!==null){const t=SV[SV_ITEMS[i][0]];return {label:'Collect '+t.name+(packUsed()+t.size>PACK_CAP?' · pack full':''),go:()=>collectItem(i)}}
 if(svWreck&&activeRegion===SALVAGE_BODY&&!flight){
  if(distance(player.n,svWreck.berth)<6&&salvage.startedAt){
   const f=svFloating();
   if(f.metal+f.mach>0)return {label:'Load salvage · '+fmt(f.metal+f.mach)+' waiting',go:loadSalvage};
  }
  if(!salvage.startedAt&&salvage.bots==='aboard'&&svAtWreck())return {label:'Begin dismantling…',go:()=>openSheet('dismantle')};
 }
 return null;
}
function salvageTravelTag(i){
 if(i!==SALVAGE_BODY||!salvage.found)return '';
 const s=salvage.cleared?'CLEARED':svBeacon()?'SALVAGE READY':salvage.startedAt?'Dismantling · '+Math.round(svProgress()*100)+'%':'Derelict · '+svItemsLeft()+' objects aboard';
 return '<span class="sv-tag'+(svBeacon()?' ready':'')+'">'+s+'</span>';
}
function svBagHtml(bag,empty){
 const ids=Object.keys(bag).filter(id=>bag[id]>0&&SV[id]);
 if(!ids.length)return '<p class="sb-empty">'+empty+'</p>';
 let h='';
 SV_CATS.forEach((c,ci)=>{
  const row=ids.filter(id=>SV[id].cat===ci).sort((a,b)=>SV[a].name.localeCompare(SV[b].name));
  if(!row.length)return;
  h+='<p class="sv-cat">'+c+'</p><div class="sv-items">'+row.map(id=>'<span>'+SV[id].name+(bag[id]>1?' <b>×'+bag[id]+'</b>':'')+'</span>').join('')+'</div>';
 });
 return h;
}
function salvageHtml(){
 const s=salvage,tabs=[['pack','Carrying'],['hold','Ship'],['home','Orbital storage'],['all','Collection']];
 const tab=svTab;
 let h='<div class="sv-meter"><span>Pack <b>'+packUsed()+'/'+PACK_CAP+'</b></span><span>Ship hold <b>'+holdUsed()+'/'+holdCap()+'</b></span>'
  +'<span>'+Object.keys(s.lifetime).length+' of '+Object.keys(SV).length+' kinds found</span></div>';
 h+='<div class="sv-tabs">'+tabs.map(([k,l])=>'<button data-do="svtab" data-tab="'+k+'"'+(k===tab?' class="on"':'')+'>'+l+'</button>').join('')+'</div>';
 if(tab==='pack')h+=svBagHtml(s.pack,'Nothing in your pack. Objects are collected aboard the wreck on Avarra.');
 if(tab==='hold'){
  h+=svBagHtml(s.hold,'The ship hold has no objects in it.');
  if(s.holdSalvage.metal+s.holdSalvage.mach)h+='<p class="sv-cat">Structural salvage</p><div class="sv-items"><span>Hull metal <b>'+fmt(s.holdSalvage.metal)+'</b></span><span>Machinery <b>'+fmt(s.holdSalvage.mach)+'</b></span></div>';
  h+='<p class="sb-note">Unload the hold at the Orbital Base\u2019s cargo unloading point. Cargo pods are fitted at its workshop.</p>';
  const nx=null;
  if(nx){const ok=false;
   h+='<div class="sb-row"><div class="sb-top"><b>Cargo pod '+(s.holdLevel+1)+' · hold '+holdCap()+' → '+HOLD_LEVELS[s.holdLevel+1]+'</b>'
    +'<button class="sb-go" data-do="holdup"'+(ok?'':' disabled')+'>Add pod</button></div><div class="sb-owed">'
    +nx.cost.map((n,i)=>n?'<span class="sb-min">'+swatch(i)+fmt(n)+' '+names[i].toLowerCase()+'</span>':'').join('')+'<span class="sb-min">'+nx.ingots+' ingots</span>'
    +(nearBase()?'':' <em>at your ship</em>')+'</div></div>';}
  else h+='<p class="sb-note">The hold has every cargo pod.</p>';
 }
 if(tab==='home'){
  h+='<p class="sb-note">Orbital storage \u00b7 kept aboard the Orbital Base.</p>'+svBagHtml(s.delivered,'Nothing in orbital storage yet. Unload your hold at the Orbital Base.');
  if(s.deliveredSalvage.metal+s.deliveredSalvage.mach)h+='<p class="sv-cat">Structural salvage · for future orbital construction</p><div class="sv-items"><span>Hull metal <b>'+fmt(s.deliveredSalvage.metal)+'</b></span><span>Machinery <b>'+fmt(s.deliveredSalvage.mach)+'</b></span></div>';
 }
 if(tab==='all'){
  let all='';
  SV_CATS.forEach((c,ci)=>{const ids=Object.keys(SV).filter(id=>SV[id].cat===ci);
   all+='<p class="sv-cat">'+c+'</p><div class="sv-items">'+ids.map(id=>s.lifetime[id]?'<span>'+SV[id].name+(s.lifetime[id]>1?' <b>×'+s.lifetime[id]+'</b>':'')+'</span>':'<span class="unk">?</span>').join('')+'</div>'});
  h+=all;
 }
 // The wreck and the crew, in one line each.
 h+='<p class="sv-cat">The wreck on Avarra</p><p class="sb-note">'+(!s.found?'Not found yet.':s.cleared?'Cleared.':svBeacon()?'Salvage ready · '+fmt(svFloating().metal+svFloating().mach)+' waiting in bundles by the beacon.'
  :s.startedAt?'Dismantling · '+Math.round(svProgress()*100)+'% · '+svSectionsDone()+'/'+SV_SECTIONS.length+' sections · '+fmt(svFloating().metal+svFloating().mach)+' in bundles'
  :svItemsLeft()+' of '+SV_ITEMS.length+' objects still aboard')+'</p>';
 h+='<p class="sb-note">Salvage bots: '+({none:'not built \u00b7 the Orbital Base workshop',aboard:'three aboard your ship',deployed:'working the wreck',waiting:'waiting by the bundles'}[s.bots]||s.bots)+'</p>';
 return ['Salvage',h];
}
let svTab='pack';
function dismantleHtml(){
 const left=svItemsLeft();
 return ['Begin dismantling?','<p class="sv-warn">Any objects left aboard will be lost when dismantling begins.</p>'
  +'<p class="sb-note">'+(left?left+' object'+(left>1?'s are':' is')+' still aboard.':'Nothing is left aboard.')+' The three bots will take the hull apart over about '+Math.round(DISMANTLE_SECONDS/60)+' minutes, even while you are elsewhere, and pack it into bundles for you to collect.</p>'
  +'<div class="sb-acts"><button class="sb-go danger" data-do="dismantle">Yes, dismantle it</button><button class="sb-plan wide" data-do="close">Not yet</button></div>'];
}
function upgradeHold(){
 const nx=HOLD_UPGRADES[salvage.holdLevel+1];
 if(!nx||!atStationWorkshop()||ingots<nx.ingots||!canPayNetwork(nx.cost,ORBITAL))return;
 payNetwork(nx.cost,ORBITAL,'Cargo pod');ingots-=nx.ingots;
 salvage.holdLevel++;placeCargoPods();
 toast('Cargo pod fitted · the hold now takes '+holdCap());sound(620,.3);saveGame();updateUI();
}
// The pods are shown where they were fitted: docked at the Orbital Base,
// beside the ship's berth - never on a planet's surface.
let cargoPods=[];
function placeCargoPods(){
 for(const p of cargoPods)p.removeFromParent();cargoPods=[];
 for(const b of [ORBITAL])for(let k=0;k<salvage.holdLevel;k++){
  const g=new THREE.Group(),n=offsetNormal(regions[b].landing,-4.6,(k-1)*1.25);
  cyl(.48,.48,1.0,'#e9eef2',g,0,.5,0,10);cyl(.5,.5,.12,'#ffb627',g,0,.62,0,10);sph(.48,'#e9eef2',g,0,1.0,0,10).scale.y=.5;
  g.position.copy(ground(n,0,b));g.quaternion.setFromUnitVectors(UP,n);
  worlds[b].details.add(g);cargoPods.push(g);
 }
}
// --- save / load ------------------------------------------------------------------
function salvageSave(){
 const s=salvage;
 return {v:1,id:s.id,found:s.found,taken:s.taken.join(''),pack:s.pack,hold:s.hold,delivered:s.delivered,lifetime:s.lifetime,
  holdLevel:s.holdLevel,bots:s.bots,startedAt:s.startedAt,lost:s.lost,
  sectionsRemoved:svSectionsDone(),recovered:svRecovered(),floating:svFloating(),
  loaded:s.loaded,holdSalvage:s.holdSalvage,deliveredSalvage:s.deliveredSalvage,
  beacon:svBeacon(),notified:s.notified,cleared:s.cleared};
}
function salvageLoad(d){
 salvage=salvageFresh();
 if(!d||typeof d!=='object')return;
 const bag=o=>{const out={};if(o&&typeof o==='object')for(const k in o){const n=Math.floor(Number(o[k]));if(SV[k]&&n>0)out[k]=n}return out};
 const pair=o=>({metal:Math.max(0,Math.floor(Number(o?.metal)||0)),mach:Math.max(0,Math.floor(Number(o?.mach)||0))});
 salvage.found=!!d.found;
 const t=typeof d.taken==='string'?d.taken:'';
 salvage.taken=SV_ITEMS.map((_,i)=>t[i]==='1'?1:0);
 salvage.pack=bag(d.pack);salvage.hold=bag(d.hold);salvage.delivered=bag(d.delivered);salvage.lifetime=bag(d.lifetime);
 salvage.holdLevel=Math.max(0,Math.min(HOLD_LEVELS.length-1,Math.floor(Number(d.holdLevel)||0)));
 salvage.bots=['none','aboard','deployed','waiting'].includes(d.bots)?d.bots:'none';
 salvage.startedAt=Math.max(0,Number(d.startedAt)||0);
 if(salvage.startedAt>Date.now())salvage.startedAt=Date.now();
 salvage.lost=Math.max(0,Math.floor(Number(d.lost)||0));
 salvage.loaded=pair(d.loaded);salvage.holdSalvage=pair(d.holdSalvage);salvage.deliveredSalvage=pair(d.deliveredSalvage);
 // Never more loaded than the wreck ever held.
 salvage.loaded.metal=Math.min(salvage.loaded.metal,SV_TOTAL.metal);salvage.loaded.mach=Math.min(salvage.loaded.mach,SV_TOTAL.mach);
 salvage.notified=!!d.notified;salvage.cleared=!!d.cleared;
 if(salvage.bots==='deployed'&&svComplete())salvage.bots='waiting';
 placeCargoPods();
}

// A small readout under the pack tile once the wreck is known: what you carry
// and what the ship holds. Tap it for the whole catalog.
function svPill(){
 let b=document.getElementById('sv-pill');
 if(!b){b=document.createElement('button');b.id='sv-pill';b.type='button';$('game').append(b);
  b.addEventListener('click',e=>{e.stopPropagation();if(sheetMode==='salvage')closeSheet();else openSheet('salvage')})}
 const show=salvage.found&&!flight;b.hidden=!show;
 if(show){const t='\u{1F9F8} Pack '+packUsed()+'/'+PACK_CAP+' · Hold '+holdUsed()+'/'+holdCap()+(svBeacon()?' · SALVAGE READY':'');if(b.textContent!==t)b.textContent=t}
}

// ===========================================================================
// ORBITAL SALVAGE & CONSTRUCTION BASE
//
// Sprocket's own station, in open space. It is a Travel destination - region
// ORBITAL, flagged station:true - but not a planet: no terrain, no minerals, no
// storage id, nothing to mine. Its deck is a small flat-shaded cap of the same
// radius every world uses, so walking, the camera and flight need nothing new;
// terrainWalkable() just keeps Sprocket inside the rail.
//
// Everything built for salvage lives here: the workshop that makes salvage
// bots and cargo pods, the unloading point, collection storage, structural
// storage, and the ground set aside for orbital construction. The twelve
// planets keep only what they already had.
// ===========================================================================
const STATION_DECK=10.2;          // walkable radius of the deck
const ST_FACILITIES=[
 {id:'unload',name:'Cargo unloading point',x:-3.2,z:4.4,r:1.0},
 {id:'collection',name:'Collection storage',x:2.6,z:6.9,r:1.4},
 {id:'workshop',name:'Orbital workshop',x:7.0,z:2.4,r:1.4},
 {id:'bay',name:'Salvage-bot assembly bay',x:6.8,z:-3.4,r:1.3},
 {id:'structural',name:'Structural storage',x:2.4,z:-7.0,r:1.4},
 {id:'construction',name:'Reserved for orbital construction',x:-5.6,z:-5.4,r:0}];
let stWorld=null;   // meshes, rebuilt every session from saved state
const stL=()=>regions[ORBITAL].landing;
const stN=(x,z)=>offsetNormal(stL(),x,-z);
function stPlace(o,n,yaw=0,lift=0){
 o.position.copy(n.clone().multiplyScalar(R+lift));
 const x=new THREE.Vector3(1,0,0).projectOnPlane(n).normalize(),z=new THREE.Vector3().crossVectors(x,n);
 o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,n,z));
 if(yaw)o.rotateY(yaw);
 return o;
}
function stPiece(x,z,yaw=0,lift=0){const g=new THREE.Group();stPlace(g,stN(x,z),yaw,lift);worlds[ORBITAL].details.add(g);return g}
const stationWalkable=n=>distance(n,stL())<STATION_DECK;
function stBlock(x,z,r){blockers.push({n:stN(x,z),r,region:ORBITAL,station:true})}
function buildStation(){
 const d=worlds[ORBITAL].details,L=stL(),q=new THREE.Quaternion().setFromUnitVectors(UP,L);
 const th=(STATION_DECK+.9)/R;
 // The deck and the hull under it.
 const deck=mesh(new THREE.SphereGeometry(R-.02,56,8,0,Math.PI*2,0,th),'#3d4a5c',d);deck.quaternion.copy(q);deck.receiveShadow=true;
 const under=mesh(new THREE.SphereGeometry(R-1.6,40,6,0,Math.PI*2,0,th*.92),'#232c38',d);under.quaternion.copy(q);under.material.side=THREE.DoubleSide;
 const keel=mesh(new THREE.ConeGeometry(4.2,6,10),'#2c3644',d);keel.quaternion.copy(q);keel.position.copy(L.clone().multiplyScalar(R-4.4));keel.rotateX(Math.PI);
 for(const [rad,col,t] of [[STATION_DECK+.9,'#ffb627',.32],[STATION_DECK*.55,'#ffd23f',.05],[3.0,'#ffd23f',.05]]){
  const a=rad/R,ring=mesh(new THREE.TorusGeometry(R*Math.sin(a),t,6,64),col,d);
  ring.quaternion.copy(q);ring.rotateX(Math.PI/2);ring.position.copy(L.clone().multiplyScalar(R*Math.cos(a)+.03));
 }
 // A rail all the way round.
 for(let k=0;k<28;k++){const a=k/28*Math.PI*2,g=stPiece(Math.cos(a)*(STATION_DECK+.55),Math.sin(a)*(STATION_DECK+.55));cyl(.07,.07,.9,'#e9eef2',g,0,.45,0,5)}
 // Out into space: solar wings, an antenna, a slow ring.
 for(const s of [1,-1]){
  const arm=stPiece(s*(STATION_DECK+2.2),0,0,.4);box(3.2,.18,.3,'#9aa3ab',arm,0,0,0);
  for(let k=0;k<3;k++){const p=stPiece(s*(STATION_DECK+4.5+k*2.3),0,0,.4);box(2.1,.06,4.6,'#2f5fa8',p,0,0,0);box(2.12,.07,.1,'#cfd6dd',p,0,0,0)}
 }
 {const g=stPiece(-7.2,5.6);cyl(.09,.14,4.2,'#cfd6dd',g,0,2.1,0,6);cyl(.7,.08,.3,'#e9eef2',g,0,4.1,0,10);sph(.16,'#ff3b30',g,0,4.35,0,6)}
 {const g=new THREE.Group();g.quaternion.copy(q);g.position.copy(L.clone().multiplyScalar(R-2.2));d.add(g);
  const ring=tor(STATION_DECK+5.5,.35,'#8fa0b2',g,0,0,0);ring.rotation.x=Math.PI/2;stWorld={ring:g}}
 // Unloading point: a hatch with a conveyor, beside the docked ship.
 {const g=stPiece(-3.2,4.4,.4);box(1.8,.12,1.4,'#2b3440',g,0,.06,0);box(1.84,.13,.16,'#ffb627',g,0,.07,-.62);box(1.84,.13,.16,'#ffb627',g,0,.07,.62);
  box(.6,.5,1.3,'#5d6b7a',g,-.95,.25,0);for(let k=0;k<4;k++)cyl(.08,.08,1.2,'#9aa3ab',g,-.6+k*.4,.16,0,6).rotation.x=Math.PI/2;stBlock(-3.9,4.4,.5)}
 // Collection storage: a little warehouse whose shelves fill with what you deliver.
 {const g=stPiece(2.6,6.9);box(3.2,1.7,1.6,'#e8d6b0',g,0,.85,-.2);box(3.3,.16,1.7,'#c0392b',g,0,1.75,-.2);
  for(const y of [.35,.8,1.25])box(3.0,.06,.55,'#8b6a4a',g,0,y,.62);stWorld.collection=new THREE.Group();g.add(stWorld.collection);stBlock(2.6,7.1,1.5);stBlock(1.4,7.1,.9);stBlock(3.8,7.1,.9)}
 // Structural storage: a racked yard; crates appear as salvage is delivered.
 {const g=stPiece(2.4,-7.0);box(3.4,.1,2.2,'#2b3440',g,0,.05,0);for(const x of [-1.6,1.6])box(.12,1.6,2.2,'#7a8fa6',g,x,.8,0);
  stWorld.yard=new THREE.Group();g.add(stWorld.yard);stBlock(2.4,-7.0,1.5);stBlock(1.2,-7.0,.9);stBlock(3.6,-7.0,.9)}
 // Orbital workshop: bench, press and terminal.
 {const g=stPiece(7.0,2.4,-Math.PI/2);box(2.6,.9,1.2,'#d35400',g,0,.45,0);box(2.7,.1,1.3,'#e9eef2',g,0,.92,0);box(.8,1.3,.6,'#5d6b7a',g,-.8,1.45,-.2);
  box(.5,.4,.08,'#6fd3e8',g,.7,1.3,-.3);cyl(.18,.18,.5,'#9aa3ab',g,.1,1.2,.2,8);stBlock(7.0,2.4,1.3)}
 // Salvage-bot assembly bay: cradles and a gantry arm.
 {const g=stPiece(6.8,-3.4,-Math.PI/2);box(2.8,.1,1.8,'#2b3440',g,0,.05,0);for(let k=0;k<3;k++)cyl(.35,.42,.18,'#ffb627',g,-.9+k*.9,.14,0,10);
  for(const x of [-1.4,1.4])box(.12,1.9,.12,'#9aa3ab',g,x,.95,-.8);box(2.9,.14,.14,'#9aa3ab',g,0,1.9,-.8);box(.2,.5,.2,'#c0392b',g,.3,1.6,-.6);stBlock(6.8,-3.4,1.2)}
 // The ground kept clear for what gets built next: marked out, not built on.
 {const g=stPiece(-5.6,-5.4,.6);box(4.2,.04,3.4,'#2a3a4a',g,0,.02,0);
  for(const [x,z] of [[-2,-1.6],[2,-1.6],[-2,1.6],[2,1.6]]){box(.5,.06,.12,'#ffd23f',g,x*.95,.05,z);box(.12,.06,.5,'#ffd23f',g,x,.05,z*.95);cyl(.06,.06,1.2,'#cfd6dd',g,x,.6,z,5)}
  box(4.1,.08,.08,'#cfd6dd',g,0,1.2,-1.6);box(4.1,.08,.08,'#cfd6dd',g,0,1.2,1.6)}
 syncStation(true);
}
let stShown='';
function syncStation(force){
 if(!stWorld)return;
 const key=JSON.stringify([salvage.delivered,salvage.deliveredSalvage,salvage.holdLevel]);
 if(key===stShown&&!force)return;stShown=key;
 // Shelves: one of each kind delivered, up to eighteen, in catalog order.
 const c=stWorld.collection;for(const o of [...c.children])o.removeFromParent();
 Object.keys(SV).filter(id=>salvage.delivered[id]>0).slice(0,18).forEach((id,k)=>{
  const g=new THREE.Group();SV[id].build(g);g.scale.setScalar(.8);g.position.set(-1.25+(k%6)*.5,.38+Math.floor(k/6)*.45,.62);c.add(g);
 });
 // Yard: a crate per hundred units delivered, up to sixteen.
 const y=stWorld.yard;for(const o of [...y.children])o.removeFromParent();
 const units=salvage.deliveredSalvage.metal+salvage.deliveredSalvage.mach;
 for(let k=0;k<Math.min(16,Math.ceil(units/100));k++)box(.62,.5,.62,k%3===2?'#6c7a86':'#a3b1bf',y,-1.1+(k%4)*.72,.3+Math.floor(k/8)*.52,-.4+(Math.floor(k/4)%2)*.75);
 placeCargoPods();
}
function animateStation(dt){if(stWorld&&activeRegion===ORBITAL)stWorld.ring.rotateY(dt*.05)}
function stNear(){
 if(activeRegion!==ORBITAL||flight)return null;
 let best=null,bd=2.6;
 for(const f of ST_FACILITIES){const d=distance(player.n,stN(f.x,f.z))-f.r;if(d<bd){bd=d;best=f}}
 return best;
}
function stationPrompt(){
 const f=stNear();if(!f)return null;
 if(f.id==='unload'){
  const objs=Object.values(salvage.hold).reduce((a,b)=>a+b,0),sal=salvage.holdSalvage.metal+salvage.holdSalvage.mach;
  return objs||sal?{label:'Unload ship cargo into orbital storage',go:()=>{if(deliverHold())saveGame();updateUI()}}
   :{label:'Cargo unloading point · the hold is empty',go:()=>toast('Nothing aboard to unload')};
 }
 if(f.id==='workshop'||f.id==='bay')return {label:f.id==='bay'?'Salvage-bot assembly bay':'Orbital workshop',go:()=>openSheet('station')};
 if(f.id==='collection')return {label:'Collection storage · '+Object.values(salvage.delivered).reduce((a,b)=>a+b,0)+' objects',go:()=>{svTab='home';openSheet('salvage')}};
 if(f.id==='structural')return {label:'Structural storage · '+fmt(salvage.deliveredSalvage.metal+salvage.deliveredSalvage.mach)+' salvage',go:()=>{svTab='home';openSheet('salvage')}};
 if(f.id==='construction')return {label:'Reserved for future orbital construction',go:()=>toast('This ground is kept clear for stations, arcologies and what comes after')};
 return null;
}
// The workshop sheet: what the station can make right now.
function stationHtml(){
 const at=stNear(),here=at&&(at.id==='workshop'||at.id==='bay');
 const row=(title,cost,ing,btn,ok,note)=>'<div class="sb-row"><div class="sb-top"><b>'+title+'</b>'+btn.replace('>',(ok&&here?'>':' disabled>'))+'</div><div class="sb-owed">'
  +cost.map((n,i)=>n?'<span class="sb-min">'+swatch(i)+fmt(n)+' '+names[i].toLowerCase()+'</span>':'').join('')+(ing?'<span class="sb-min">'+ing+' ingots</span>':'')+'</div>'+(note?'<p class="sb-note">'+note+'</p>':'')+'</div>';
 let h='<p class="sb-note">Materials are drawn from wherever they are stored across your worlds; ingots from your stock.</p>';
 const bots=salvage.bots;
 h+=bots==='none'?row('Salvage bot crew (3)',SALVAGE_BOTS.cost,SALVAGE_BOTS.ingots,'<button class="sb-go" data-do="stbots">Build</button>',canPayNetwork(SALVAGE_BOTS.cost,ORBITAL)&&ingots>=SALVAGE_BOTS.ingots,
  'Three small dismantling bots. They ride aboard your ship until you start a salvage job.')
  :'<div class="sb-row"><div class="sb-top"><b>Salvage bot crew</b><em>'+({aboard:'aboard your ship',deployed:'working a wreck',waiting:'waiting by their bundles'}[bots])+'</em></div></div>';
 const nx=HOLD_UPGRADES[salvage.holdLevel+1];
 h+=nx?row('Cargo pod '+(salvage.holdLevel+1)+' · hold '+holdCap()+' → '+HOLD_LEVELS[salvage.holdLevel+1],nx.cost,nx.ingots,'<button class="sb-go" data-do="holdup">Fit pod</button>',canPayNetwork(nx.cost,ORBITAL)&&ingots>=nx.ingots,'')
  :'<p class="sb-note">The ship carries every cargo pod.</p>';
 if(!here)h+='<p class="sb-note"><em>Stand at the orbital workshop to build.</em></p>';
 return ['Orbital workshop',h];
}

// ---------------------------------------------------------------------------
// EVERYTHING YOU CAN BUILD, IN ONE LIST.
//
// Drill marks, ship modules, helpers, helper upgrades and Workshop equipment
// live in different menus, sorted by what system they belong to. This is the
// same set seen the other way round: by what you can do about each of them right
// now. Plans, the build list and the mineral sheet all read from it.
// Each entry: {id, label, note, full (whole recipe), key (pledge key, or null for
// a build paid in one go), act(), mineral (for helpers), here (finishable on this
// world when stocked)}.
// ---------------------------------------------------------------------------
const EQUIPMENT=[['ws-drilltip','drilltip-buy','Reinforced Drill Tip',()=>DRILLTIP.cost],
 ['ws-water','water-buy','Thermal Water Carrier',()=>WATERTOOL.cost],
 ['ws-torch','torch-buy','Thermal Torch',()=>TORCH.cost],
 ['ws-stoker','stoker-buy','Thermal Support Helper',()=>STOKER.cost,'stoker'],
 ['ws-aether','aether-buy','Aetherite Extraction Tool',()=>AETHERTOOL.cost]];
let buildCache=null,buildCacheAt=0;
function builds(){
 const t=performance.now();
 if(buildCache&&t-buildCacheAt<150)return buildCache;
 const out=[],dc=drillCosts[drill],m=modules[moduleCount];
 if(dc)out.push({id:'drill'+drill,label:'Drill Mark '+(drill+1),note:'unlocks '+drillLabel(drill+1),
  full:dc,key:'drill',act:upgradeDrill,anchor:'drill-buy'});
 if(m)out.push({id:'module'+moduleCount,label:m[0],note:m[2],full:m[1],key:'module',act:installModule,anchor:'module-buy'});
 for(let i=0;i<names.length;i++){
  if(!botMineable(i)||!unlocked(i))continue;
  const count=workers.filter(w=>w.type===i).length;
  if(count<5)out.push({id:'helper'+i+'-'+count,label:names[i]+' helper '+(count+1),note:'mines '+names[i].toLowerCase()+' on the world it is built on',
   full:costOfBot(i),key:'helper'+i,act:()=>buyBot(i),mineral:i,anchor:'bot-'+i,here:()=>!!chooseBotSite(i)});
  if(count&&levels[i]<5)out.push({id:'upgrade'+i+'-'+levels[i],label:names[i]+' helpers to Lv '+(levels[i]+1),note:'doubles their output',
   full:botCosts[i].map(n=>Math.ceil(n*15*Math.pow(7,levels[i]))),key:'upgrade'+i,act:()=>upgradeBot(i),anchor:'upgrade-'+i});
 }
 for(const [group,btn,label,cost,key] of EQUIPMENT){
  const g=$(group),b=$(btn);
  if(!g||!b||g.hidden||b.hidden||/^\s*built/i.test(b.textContent))continue;
  out.push({id:'eq-'+btn,label,note:'Workshop equipment',full:cost(),key:key||null,act:()=>b.click(),anchor:btn,button:b});
 }
 for(const e of out)describeBuild(e);
 buildCache=out;buildCacheAt=t;
 return out;
}
// What is owed, what is in, and which of three things to do about it.
function describeBuild(e){
 const n=names.length,full=Array.from({length:n},(_,i)=>e.full[i]||0);
 e.full=full;
 e.given=e.key?pledgeFor(e.key).slice():Array(n).fill(0);
 e.owed=e.key?pledgeShortfall(e.key,full):full.slice();
 const short=missing(e.owed);
 e.short=short;
 let have=0,want=0;
 for(let i=0;i<n;i++){if(!full[i])continue;want+=full[i];
  have+=Math.min(full[i],(e.given[i]||0)+Math.min(reachableRaw(i),e.owed[i]||0));}
 e.pct=want?have/want:1;
 e.stocked=e.owed.every(v=>v<1);
 e.ship=shipListFor(e.owed);
 const shippable=new Set(e.ship.map(q=>q.type));
 const allHere=short.every(v=>v<1);
 e.elsewhere=e.here&&!e.here()&&(e.stocked||allHere);
 e.status=allHere&&!e.elsewhere?'ready'
  :e.elsewhere?'elsewhere'
  :short.every((v,i)=>v<1||shippable.has(i))&&e.ship.length?'ship':'mine';
 return e;
}
const buildById=id=>builds().find(b=>b.id===id)||null;

// ---------------------------------------------------------------------------
// PLANS. Up to three builds you picked yourself; the first becomes the goal card.
// Ids carry the level, so a plan for Drill Mark 11 falls away once it is built
// rather than quietly becoming a plan for Mark 12.
// ---------------------------------------------------------------------------
const PLAN_MAX=3;
let plans=[];
const planned=id=>plans.includes(id);
function togglePlan(id){
 if(planned(id)){plans=plans.filter(p=>p!==id);toast('Removed from your plan')}
 else{
  if(plans.length>=PLAN_MAX){toast('Three plans at most · unplan one first');sound(220,.2);return}
  plans.push(id);const b=buildById(id);toast('Planned · '+(b?b.label:'build')+' is on your goal card');
 }
 sound(420,.25);buildCache=null;saveGame();updateUI();
}
function livePlans(){
 const all=builds();
 plans=plans.filter(id=>all.some(b=>b.id===id));
 return plans.map(id=>all.find(b=>b.id===id));
}
function planGoal(){
 const p=livePlans();if(!p.length)return null;
 const e=p[0];
 return {label:e.label,cost:e.owed,effect:e.note,ready:e.status==='ready',kind:e.key,full:e.full,act:e.act,entry:e,planned:true};
}
// One small Plan toggle beside every build button in Helpers and the Workshop.
function syncPlanButtons(){
 const all=builds(),byAnchor=new Map(all.map(b=>[b.anchor,b]));
 const anchors=['drill-buy','module-buy',...names.map((_,i)=>'bot-'+i),...names.map((_,i)=>'upgrade-'+i),...EQUIPMENT.map(x=>x[1])];
 for(const a of anchors){
  const el=$(a);if(!el)continue;
  let pb=document.getElementById('plan-'+a);
  if(!pb){pb=document.createElement('button');pb.id='plan-'+a;pb.className='plan-toggle';pb.type='button';
   el.insertAdjacentElement('afterend',pb);
   pb.addEventListener('click',ev=>{ev.stopPropagation();const id=pb.dataset.id;if(id)togglePlan(id)});}
  const b=byAnchor.get(a);
  pb.hidden=!b||el.hidden;
  if(b){pb.dataset.id=b.id;const on=planned(b.id),t=on?'★ Planned · on your goal card':'☆ Plan '+b.label;
   if(pb.textContent!==t)pb.textContent=t;pb.classList.toggle('on',on);}
 }
}

// ---------------------------------------------------------------------------
// THE SHEET: one bottom sheet for the build list, a mineral, and the welcome-back
// summary. It keeps the world visible above it and closes like any other panel.
// ---------------------------------------------------------------------------
let sheetMode='',sheetArg=-1,awayReport=null;
function sheetEl(){
 let s=document.getElementById('sheet');
 if(s)return s;
 s=document.createElement('section');s.id='sheet';s.hidden=true;s.setAttribute('aria-label','Details');
 s.innerHTML='<div class="sheet-head"><strong id="sheet-title"></strong><button id="sheet-close" aria-label="Close">Close</button></div><div id="sheet-body"></div>';
 $('game').append(s);
 s.querySelector('#sheet-close').onclick=()=>closeSheet();
 s.addEventListener('click',sheetClick);
 return s;
}
function openSheet(mode,arg=-1){closeHud('sheet');sheetMode=mode;sheetArg=arg;sheetEl().hidden=false;sound(360);updateUI()}
function closeSheet(){if(!sheetMode)return;sheetMode='';sheetEl().hidden=true;updateUI()}
function renderSheet(){
 if(!sheetMode)return;
 const s=sheetEl();let title='',body='';
 if(sheetMode==='builds')[title,body]=buildListHtml();
 else if(sheetMode==='mineral')[title,body]=mineralHtml(sheetArg);
 else if(sheetMode==='away')[title,body]=awayHtml();
 else if(sheetMode==='order')[title,body]=orderHtml();
 else if(sheetMode==='salvage')[title,body]=salvageHtml();
 else if(sheetMode==='dismantle')[title,body]=dismantleHtml();
 else if(sheetMode==='station')[title,body]=stationHtml();
 if($('sheet-title').innerHTML!==title)$('sheet-title').innerHTML=title;
 const b=$('sheet-body');if(b.innerHTML!==body)b.innerHTML=body;
}
function sheetClick(e){
 const el=e.target.closest('[data-do]');if(!el)return;
 e.stopPropagation();
 const d=el.dataset.do,id=el.dataset.id,m=+el.dataset.m,w=+el.dataset.w;
 const b=id?buildById(id):null;
 if(d==='plan'&&id)togglePlan(id);
 else if(d==='act'&&b){b.act();buildCache=null}
 else if(d==='ship'&&b)shipWhatsMissing(b.owed);
 else if(d==='unqueue'){cargoQueue=[];toast('Queued runs cancelled \u00b7 nothing had left yet');saveGame()}
 else if(d==='mineral')openSheet('mineral',m);
 else if(d==='builds')openSheet('builds');
 else if(d==='fly'){closeSheet();travelTo(w)}
 else if(d==='shipmin')shipMineral(m);
 else if(d==='keep')setStanding(activeRegion,m,+el.dataset.v);
 else if(d==='close')closeSheet();
 else if(d==='svtab')svTab=el.dataset.tab;
 else if(d==='holdup')upgradeHold();
 else if(d==='dismantle')startDismantling();
 else if(d==='stbots')buySalvageBots();
 updateUI();
}
const pctBar=p=>'<span class="sb-bar"><i style="width:'+Math.round(p*100)+'%"></i></span>';
const swatch=i=>'<i class="sw" style="background:'+colors[i]+'"></i>';
function owedLine(e){
 const parts=[];
 for(let i=0;i<e.owed.length;i++)if(e.owed[i]>=1){
  const where=e.short[i]<1?'here':(fieldWorlds(i).filter(x=>x!==planetLabel(activeRegion))[0]||'here');
  parts.push('<button class="sb-min" data-do="mineral" data-m="'+i+'">'+swatch(i)+fmt(Math.ceil(e.owed[i]))+' '+names[i].toLowerCase()+' <s>'+where+'</s></button>');
 }
 return parts.join('');
}
function buildRow(e){
 const near=nearBase();let act='';
 if(e.status==='ready')act=near?'<button class="sb-go" data-do="act" data-id="'+e.id+'">'+(e.key&&!e.stocked?'Hand over':'Build')+'</button>':'<em>at the ship</em>';
 else if(e.status==='ship')act='<button class="sb-go" data-do="ship" data-id="'+e.id+'">Ship in</button>';
 else if(e.status==='elsewhere')act='<em>assemble on '+(fieldWorlds(e.mineral)[0]||'its world')+'</em>';
 return '<div class="sb-row"><div class="sb-top"><b>'+e.label+'</b><span class="sb-pct">'+Math.round(e.pct*100)+'%</span>'
  +'<button class="sb-plan'+(planned(e.id)?' on':'')+'" data-do="plan" data-id="'+e.id+'">'+(planned(e.id)?'★':'☆')+'</button>'+act+'</div>'
  +pctBar(e.pct)+'<div class="sb-owed">'+(e.stocked?'<s>everything delivered</s>':owedLine(e))+'</div></div>';
}
function buildListHtml(){
 const all=builds().slice().sort((a,b)=>b.pct-a.pct);
 const groups=[['ready','Ready to do at the ship'],['ship','Finish by shipping'],['elsewhere','Stocked · finish on another world'],['mine','Needs mining']];
 let h='';
 for(const [k,t] of groups){const rows=all.filter(e=>e.status===k);if(!rows.length)continue;
  h+='<p class="sb-group">'+t+'</p>'+rows.map(buildRow).join('');}
 // Greyed next unlocks: helpers you cannot build yet, and why.
 const locked=[];for(let i=0;i<names.length;i++)if(botMineable(i)&&!unlocked(i))locked.push(names[i]+' helpers · '+lockReason(i).split(' · ')[0].toLowerCase());
 if(locked.length)h+='<p class="sb-group">Next unlocks</p><div class="sb-locked">'+locked.slice(0,4).map(l=>'<span>'+l+'</span>').join('')+'</div>';
 return ['All builds',h||'<p class="sb-empty">Nothing left to build.</p>'];
}
function mineralHtml(i){
 if(!(i>=0&&i<names.length))return ['',''];
 const rows=[];let total=legacyRaw(i);
 for(let b=0;b<regions.length;b++){
  const stock=localRaw(b,i),fields=deposits.filter(d=>d.type===i&&d.region===b).length,crew=workers.filter(w=>w.type===i&&w.site.region===b).length;
  total+=stock;
  if(stock<1&&!fields)continue;
  rows.push('<tr'+(b===activeRegion?' class="here"':'')+'><td>'+planetLabel(b)+(b===activeRegion?' <s>here</s>':'')+'</td><td>'+fmt(Math.floor(stock))+'</td><td>'+(fields||'–')+'</td><td>'+(crew||'–')+'</td><td>'
   +(b!==activeRegion&&nearBase()&&canFlyTo(b)?'<button data-do="fly" data-w="'+b+'">Fly</button>':'')+'</td></tr>');
 }
 let h='<p class="sb-total">'+swatch(i)+fmt(Math.floor(total))+' '+names[i].toLowerCase()+' across your worlds'+(legacyRaw(i)>=1?' (incl. '+fmt(legacyRaw(i))+' old stockpile)':'')+'</p>';
 h+='<div class="sb-table"><table><tr><th>World</th><th>Stored</th><th>Fields</th><th>Helpers</th><th></th></tr>'+rows.join('')+'</table></div>';
 const acts=[];
 const avail=cargoAvailable(i);
 if(shippingReady()&&avail>=1&&!isStation(activeRegion))
  acts.push('<button class="sb-go" data-do="shipmin" data-m="'+i+'">Ship '+fmt(Math.min(avail,shipMineralAmount(i)))+' here</button>');
 const hb=builds().find(e=>e.mineral===i&&e.id.startsWith('helper'));
 if(hb)acts.push('<button class="sb-plan wide'+(planned(hb.id)?' on':'')+'" data-do="plan" data-id="'+hb.id+'">'+(planned(hb.id)?'★ Helper planned':'☆ Plan a '+names[i].toLowerCase()+' helper')+'</button>');
 else if(botMineable(i)&&!unlocked(i))acts.push('<em>Helpers: '+lockReason(i).split(' · ')[0].toLowerCase()+'</em>');
 if(acts.length)h+='<div class="sb-acts">'+acts.join('')+'</div>';
 if(standingUnlocked()&&!isStation(activeRegion)){
  const keep=standingFor(activeRegion,i);
  h+='<div class="sb-keep"><span>Keep at least <b>'+(keep?fmt(keep):'none')+'</b> on '+planetLabel(activeRegion)+'</span>'
   +'<button data-do="keep" data-m="'+i+'" data-v="'+Math.max(0,keep-500)+'"'+(keep?'':' disabled')+'>−</button>'
   +'<button data-do="keep" data-m="'+i+'" data-v="'+(keep+500)+'">+</button></div>'
   +'<p class="sb-note">The freighter tops this world up by itself whenever it is free.</p>';
 }
 const uses=builds().filter(e=>e.owed[i]>=1);
 if(uses.length)h+='<p class="sb-group">Still needed for</p>'+uses.map(e=>'<div class="sb-use"><span>'+e.label+'</span><b>'+fmt(Math.ceil(e.owed[i]))+'</b>'
  +'<button class="sb-plan'+(planned(e.id)?' on':'')+'" data-do="plan" data-id="'+e.id+'">'+(planned(e.id)?'★':'☆')+'</button></div>').join('');
 return [swatch(i)+names[i],h];
}
const canFlyTo=b=>{const r=regions[b];return !!r&&moduleCount>=r.required&&drill>=(r.requiredDrill||1)
 &&(r.requiredVisit===undefined||visited.has(regions[r.requiredVisit].name))};
// Enough for what your plans and goal still lack here, or one full run.
function shipMineralAmount(i){
 let need=0;for(const e of livePlans())need+=e.owed[i]||0;
 if(goalInfo&&goalInfo.cost)need=Math.max(need,goalInfo.cost[i]||0);
 const short=need-reachableRaw(i)-cargoInbound(i,activeRegion);
 return Math.max(1,Math.ceil(short>=1?short:CARGO.cap));
}
function shipMineral(i){
 const amount=Math.min(cargoAvailable(i),shipMineralAmount(i));
 if(amount<1)return;
 const cost=Array(names.length).fill(0);cost[i]=amount+reachableRaw(i);
 shipWhatsMissing(cost);
}
// Welcome back, once, in one place: what each world gathered while you were gone.
function awayHtml(){
 const r=awayReport;if(!r)return ['',''];
 const byWorld=new Map();
 for(const [b,t,g] of r.gains){if(!byWorld.has(b))byWorld.set(b,[]);byWorld.get(b).push([t,g])}
 let h='<p class="sb-total">Away '+awayTime(r.seconds)+'</p>';
 for(const [b,list] of byWorld)h+='<div class="sb-away"><b>'+planetLabel(b)+'</b><span>'
  +list.filter(([,g])=>g>=1).map(([t,g])=>swatch(t)+'+'+fmt(Math.floor(g))+' '+names[t].toLowerCase()).join(' ')+'</span></div>';
 const ready=builds().filter(e=>e.status==='ready').length;
 if(ready)h+='<p class="sb-ready">✓ '+ready+' build'+(ready>1?'s':'')+' ready at the ship <button data-do="builds">See them</button></p>';
 h+='<div class="sb-acts"><button class="sb-go" data-do="close">Carry on</button></div>';
 return ['While you were away',h];
}
// Everything you could build, with what it still lacks on this world and where
// that is - and one Order button that ships it all here.
function orderHtml(){
 const title='Order to '+planetLabel(activeRegion);
 if(isStation(activeRegion))return [title,'<p class="sb-empty">The freighter delivers to planets\u2019 cargo pads. Order from the world where you are building.</p>'];
 if(!shippingReady())return [title,'<p class="sb-empty">Build the Cargo Spacecraft first \u00b7 then anything stored on another world can be ordered here.</p>'];
 const all=builds().slice().sort((a,b)=>(planned(b.id)-planned(a.id))||(b.ship.length?1:0)-(a.ship.length?1:0)||b.pct-a.pct);
 let h='';const q=cargoQueueHtml();if(q)h+='<div class="goal-ship">'+q+'</div>';
 for(const e of all){
  if(e.short.every(v=>v<1))continue;   // nothing to fetch: it can be done here already
  const need=[];
  for(let i=0;i<e.short.length;i++)if(e.short[i]>=1){
   const coming=cargoInbound(i,activeRegion),src=cargoSources(i)[0];
   need.push('<span class="sb-min">'+swatch(i)+fmt(e.short[i])+' '+names[i].toLowerCase()+' <s>'
    +(coming>=e.short[i]?'on the way':src!==undefined?'from '+planetLabel(src):'not mined yet \u00b7 '+(fieldWorlds(i)[0]||''))+'</s></span>');
  }
  const btn=e.ship.length?'<button class="sb-go" data-do="ship" data-id="'+e.id+'">Order</button>'
   :'<em>'+(e.short.some((v,i)=>v>=1&&cargoInbound(i,activeRegion)>=v)?'on the way':'nothing stored to send yet')+'</em>';
  h+='<div class="sb-row"><div class="sb-top"><b>'+(planned(e.id)?'\u2605 ':'')+e.label+'</b><span class="sb-pct">'+Math.round(e.pct*100)+'%</span>'+btn+'</div>'
   +'<div class="sb-owed">'+need.join('')+'</div></div>';
 }
 return [title,h||'<p class="sb-empty">Nothing to order \u00b7 everything your builds need is already here or delivered.</p>'];
}
const awayTime=s=>s>=3600?Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m':Math.max(1,Math.floor(s/60))+'m';

// ---------------------------------------------------------------------------
// STANDING REQUESTS. "Keep at least N here": once the freighter is built, the
// freighter tops a world up by itself whenever it has nothing else to do. The
// run limits stay - one mineral, 2,000 a trip - so what you ask for still matters.
// ---------------------------------------------------------------------------
let standing={};   // 'body:type' -> amount
const standingUnlocked=()=>shippingReady();
const standingFor=(b,t)=>standing[b+':'+t]||0;
function setStanding(b,t,v){
 v=Math.max(0,Math.min(50000,Math.round(v)));
 if(v)standing[b+':'+t]=v;else delete standing[b+':'+t];
 toast(v?'Keeping at least '+fmt(v)+' '+names[t].toLowerCase()+' on '+planetLabel(b):'No standing request for '+names[t].toLowerCase()+' here');
 sound(400,.2);saveGame();updateUI();
}
function topUpStanding(){
 if(!standingUnlocked()||cargoRun||cargoQueue.length)return;
 for(const k in standing){
  const [b,t]=k.split(':').map(Number),want=standing[k];
  if(!regions[b]||!(t>=0&&t<names.length))continue;
  const have=localRaw(b,t)+cargoInbound(t,b);
  if(have+1>=want)continue;
  const avail=cargoAvailable(t,b);
  if(avail<CARGO.step&&avail<want-have)continue;   // not worth a trip yet
  cargoQueue.push({type:t,amount:Math.min(want-have,avail),to:b,standing:true});
  return;
 }
}

// The goal card answers three things without opening a menu: what is still owed,
// where each piece of it is right now, and the one thing to do about it from where
// you are standing. The sentence under the title is the objective line, which the
// layout used to hide.
let goalHere=[];
function goalRows(g){
 const rows=[];
 for(let i=0;i<g.cost.length;i++){
  const owe=Math.ceil(g.cost[i]||0);if(owe<1)continue;
  const stored=Math.min(owe,Math.floor(spendableRaw(activeRegion,i,true)));
  const held=Math.min(owe-stored,Math.floor(cargo[i]||0)),rest=owe-stored-held;
  const here=deposits.some(d=>d.type===i&&sameSurface(d.region,activeRegion)&&regionOpen(d.region));
  const away=fieldWorlds(i).filter(w=>w!==planetLabel(activeRegion));
  rows.push({i,owe,stored,held,rest,here,away});
 }
 return rows;
}
// One instruction, the next thing to do from where you stand, with the button that
// does it. Everything else on the card is a glance: what is owed and where.
function goalStep(rows,g){
 const near=nearBase(),lc=r=>names[r.i].toLowerCase();
 // A helper that is fully stocked and has its field on this world: one press.
 if(near){const a=builds().find(e=>e.mineral>=0&&e.stocked&&e.here&&e.here()&&(planned(e.id)||!plans.length));
  if(a)return {say:'Your '+names[a.mineral].toLowerCase()+' helper is stocked \u00b7 assemble it here',btn:'<button data-go="act" data-id="'+a.id+'">Assemble</button>'};}
 if(g.act&&!g.kind&&g.ready)return near?{say:'Ready \u00b7 '+g.label,btn:'<button data-go="give">Build</button>'}:{say:'Ready \u00b7 build '+g.label+' at the ship'};
 const give=g.kind?rows.filter(r=>r.stored||r.held):[];
 if(give.length)return near?{say:'Hand over the '+give.map(lc).join(' and '),btn:'<button data-go="give">Hand over</button>'}
  :{say:'Take the '+give.map(lc).join(' and ')+' back to the ship · follow the ship arrow'};
 const carry=rows.filter(r=>r.held);
 if(carry.length)return {say:'Take the '+carry.map(lc).join(' and ')+' back to the ship'};
 const dig=rows.find(r=>r.rest&&r.here);
 if(dig)return {say:'Mine '+lc(dig)+' here · follow the green arrow'};
 const ship=goalShipList();
 if(ship.length){
  const what=ship.map(q=>fmt(q.amount)+' '+names[q.type].toLowerCase()).join(' + ');
  const from=[...new Set(ship.map(q=>cargoSources(q.type)[0]).filter(b=>b!==undefined).map(planetLabel))];
  const runs=ship.reduce((a,q)=>a+Math.ceil(q.amount/CARGO.cap),0);
  return {say:'Order '+what+' here \u00b7 from '+from.slice(0,3).join(', ')+' \u00b7 '+runs+' run'+(runs>1?'s':'')
    +', about '+Math.ceil(runs*CARGO.seconds/60)+' min',btn:'<button data-go="ship">Order</button>'};}
 const coming=rows.filter(r=>r.rest&&cargoInbound(r.i,activeRegion)>0);
 if(coming.length)return {say:'The '+coming.map(lc).join(' and ')+' '+(coming.length>1?'are':'is')+' on the way \u00b7 the freighter brings it here'};
 const fly=rows.find(r=>r.rest&&r.away.length);
 if(fly)return near?{say:'Fly to '+fly.away[0]+' for '+lc(fly),btn:'<button data-go="fly">Fly</button>'}
  :{say:'Go back to the ship, then fly to '+fly.away[0]+' for '+lc(fly)};
 return null;
}
// A stocked build's whole recipe, so what has already been handed over is still
// on the card. Without it a delivered mineral simply vanished from the list and
// the percentage dropped - it read as the delivery going nowhere.
function goalFullCost(g){
 if(g.full)return g.full;
 if(g.kind==='drill')return drillCosts[drill]||null;
 if(g.kind==='module')return modules[moduleCount]?modules[moduleCount][1]:null;
 return null;
}
// Delivered counts in full; for what is still owed, what you hold toward it.
function goalDone(g,full){
 if(!full)return goalProgress(g.cost);
 const given=pledgeFor(g.kind);let have=0,want=0;
 for(let i=0;i<full.length;i++){if(!full[i])continue;want+=full[i];
  have+=Math.min(full[i],(given[i]||0)+Math.min(reachableRaw(i),g.cost[i]||0));}
 return want?have/want:1;
}
function deliveredChips(g,full){
 if(!full)return '';
 const given=pledgeFor(g.kind);let h='';
 for(let i=0;i<full.length;i++)if(full[i]&&(given[i]||0)>=full[i]-1e-8)
  h+='<span class="goal-chip2 chip-done"><i style="background:'+colors[i]+'"></i>\u2713 '+fmt(full[i])+' '+names[i]+' <s>delivered</s></span>';
 return h;
}
// Your plans under the goal: tap one to put it on top, the cross to drop it.
function plansStrip(){
 const p=livePlans();
 let h='<div class="goal-plans">';
 p.forEach((e,k)=>{h+='<span class="plan-pill'+(k?'':' top')+'"><button data-go="top" data-id="'+e.id+'">\u2605 '+e.label+' \u00b7 '+Math.round(e.pct*100)+'%</button>'
  +'<button data-go="unplan" data-id="'+e.id+'" aria-label="Unplan">\u00d7</button></span>'});
 return h+'<button class="goal-link" data-go="builds">'+(p.length?'All builds':'All builds \u00b7 plan one')+' \u25b8</button></div>';
}
function goalChip(r){
 const where=r.stored||r.held?'at hand':r.here?'here':r.away.length?r.away[0]:'not found yet';
 const given=goalInfo&&goalInfo.kind?pledgeFor(goalInfo.kind)[r.i]||0:0;
 return '<span class="goal-chip2" data-mineral="'+r.i+'"><i style="background:'+colors[r.i]+'"></i>'+fmt(r.owe)+' '+names[r.i]+' <s>'+where
  +(given>=1?' \u00b7 '+fmt(given)+' in':'')+'</s></span>';
}
function renderGoalCard(){
 let text=$('objective').textContent,g=goalInfo;
 const pg=planGoal();if(pg){g=goalInfo=pg;text=pg.label+' \u00b7 '+pg.effect}
 syncPlanButtons();renderSheet();
 if(!g){goalHere=[];const qn=cargoQueueHtml(),h='<span class="goal-next">'+text+'</span>'+(qn?'<div class="goal-ship">'+qn+'</div>':'');if($('mobile-objective').innerHTML!==h)$('mobile-objective').innerHTML=h;$('goal-summary').textContent='Next: '+text.replace(/^Next[: ·]*/i,'');return}
 const rows=goalRows(g),full=goalFullCost(g),pct=Math.round(goalDone(g,full)*100);
 goalHere=rows.filter(r=>r.rest&&r.here).map(r=>r.i);
 const step=goalStep(rows,g);let html;
 if(g.ready&&!step)html='<div class="goal-step"><span>✓ Ready · build it at the ship</span></div>';
 else html='<div class="goal-step"><span>'+(step?step.say:text)+'</span>'+(step&&step.btn||'')+'</div>'
  +'<div class="goal-chips">'+rows.map(goalChip).join('')+deliveredChips(g,full)+'</div>';
 html+=plansStrip();
 const qn=cargoQueueHtml();if(qn)html+='<div class="goal-ship">'+qn+'</div>';
 if($('mobile-objective').innerHTML!==html)$('mobile-objective').innerHTML=html;
 $('goal-summary').textContent=g.label+(g.ready?' · Ready':' · '+pct+'%'+(full?' delivered':''));
}
// The nearest field on this world of something the goal still needs. Nothing to
// point at once the pack is full: then the ship arrow is the one that matters.
function goalTarget(){
 if(!goalInfo||!goalHere.length||cargo.reduce((a,b)=>a+b,0)>=capacity)return null;
 let best=null,bd=Infinity;
 for(const d of deposits){
  if(d.region!==activeRegion||d.remaining<=0||!goalHere.includes(d.type))continue;
  const k=distance(player.n,d.n);if(k<bd){bd=k;best=d}
 }
 return best;
}
function updateUI(){let lightButton=$('drop-light');lightButton.hidden=!darkBody(activeRegion)||!!flight||watchConstruction;const laid=lightsOn(activeRegion);lightButton.disabled=laid>=VESPER_LIGHT_CAP;lightButton.textContent='Drop light '+laid+'/'+VESPER_LIGHT_CAP;updateBotsUI();let sum=cargo.reduce((a,b)=>a+b,0);$('capacity').textContent=fmt(sum)+' / '+fmt(capacity);$('cargo-count').textContent=fmt(sum)+' / '+fmt(capacity);$('cargo-fill').style.width=Math.min(100,sum/capacity*100)+'%';$('fill').style.width=sum/capacity*100+'%';const smeltReady=nearSmelter();
 $('solar-place-panel').hidden=!placingSolar;
 if(placingSolar)$('solar-status').textContent=solarGhostOk?'Solar panel will fit here':'Too close to something · move along';
 $('solar-place').hidden=!placingSolar;$('solar-place').disabled=!solarGhostOk;$('solar-place-label').textContent='Place panel';
 $('solar-cancel').hidden=!placingSolar;$('solar-cancel-label').textContent='Cancel';
 $('pad-place-panel').hidden=!placingPad;
 if(placingPad)$('pad-status').textContent=padGhostOk?'Launch pad will fit here':'Too close to something \u00b7 move along';
 $('pad-place').hidden=!placingPad;$('pad-place').disabled=!padGhostOk;$('pad-place-label').textContent='Place launch pad';
 $('pad-cancel').hidden=!placingPad;$('pad-cancel-label').textContent='Cancel';
 $('smelter-help').hidden=!(smeltReady&&!smelterHelpSeen);
 const held=spendableRaw(SMELTER_BODY,0,true),busy=smeltBusy();
 if(!busy)smeltClamp();
 const need=smeltPick*SMELT.cost,canPay=held>=need,powered=hasPower();
 updateShipUI();
 $('smelter-panel').hidden=!smeltReady;
 if(smeltReady){
  $('sp-store').textContent=fmt(held);
  $('sp-job').textContent=fmt(need);
  $('sp-yield').textContent=smeltPick+' ingot'+(smeltPick===1?'':'s');
  $('sp-power').textContent=powered?'Solar \u00b7 ready':'None';
  $('sp-power').className=powered?'ok':'bad';
  $('sp-progress').textContent=busy?smelterState.remaining+' batch'+(smelterState.remaining===1?'':'es')+' left \u00b7 '+Math.ceil(smelterState.remaining*SMELT.seconds-smelterState.progress)+'s':'Idle';
  $('sp-progress').className=busy?'ok':'';
  $('sp-ready').textContent=smelterState.output+' ingot'+(smelterState.output===1?'':'s');
  $('sp-banked').textContent=fmt(ingots);
  $('sp-qty').textContent=fmt(need);
  // The stepper only moves a number. Aluminum is taken in startSmeltJob, never here.
  $('smelt-less').disabled=busy||smeltPick<=1;
  $('smelt-more').disabled=busy||need+SMELT.cost>held;
  $('smelt').disabled=busy||!canPay||!powered;
  $('smelt-label').textContent=busy?'Smelting\u2026':'Start Smelting';
  $('collect-ingots').hidden=smelterState.output<=0;
  $('collect-ingots-label').textContent='Collect '+smelterState.output+' ingot'+(smelterState.output===1?'':'s');
  const why=busy?'':!powered?'No power \u2014 build a solar panel at the workshop.'
   :!canPay?('Need '+fmt(need)+' '+names[0].toLowerCase()+' in ship storage.'
     +(cargo[0]>0?' You are carrying '+fmt(cargo[0])+' \u2014 walk to the ship to unload it first.':''))
   :'';
  $('sp-why').hidden=!why;$('sp-why').textContent=why;
 }
 $('cargo').textContent=sum?cargo.map((n,i)=>n?fmt(n)+' '+names[i].toLowerCase():'').filter(Boolean).join(' · '):'Pack empty · ready to explore';$('totals').innerHTML='<p class="store-section">LEGACY STOCKPILE</p>'+'<p class="store-note">Collected before planetary storage. Spendable anywhere, for any project.</p>'+names.map((n,i)=>'<div'+(storageFocus===String(i)?' class="store-focus"':'')+'><i style="background:'+colors[i]+'"></i>'+n+'<b>'+fmt(store[i])+'</b></div>').join('')+'<p class="store-section">LEGACY · PROCESSED MATERIALS</p>'+'<div'+(storageFocus==='ingots'?' class="store-focus"':'')+'><i class="ingot"></i>Aluminum Ingots<b>'+fmt(ingots)+'</b></div>'+planetaryStorageHTML();let button=$('action');button.disabled=nearFormation()?!specialDrill:(!target||!unlocked(target.type)||aetherBlocked(target)||sum>=capacity||target.remaining<=0);button.dataset.status=(()=>{const f=nearFormation();return f?(specialDrill?(miningGiant===f?'Breaking the formation · '+f.hp+' strikes to go':'Reinforced Formation · drill to break it'):'Reinforced Formation · needs the Reinforced Drill Tip'):null})()||(sum>=capacity?'Cargo full · return to ship':!target?'Approach a mineral field':(aetherBlocked(target)?'Aetherite seam \u00b7 needs the Aetherite Extraction Tool from the Workshop':'')||lockReason(target.type)|| (lavaBlocked(target)?(target.lava.state==='molten'?'Molten lava \u2014 pour water to make Obsidian':target.lava.state==='cooling'?'Cooling\u2026':'Refilling \u00b7 '+Math.ceil(target.lava.timer)+'s'):'')||(target.remaining<=0?'Field depleted · returns in '+Math.max(0,Math.ceil((target.readyAt-Date.now())/1000))+'s':mining?'Mining '+(target.large?'large outcrop · ':'')+names[target.type]:'Mine '+(target.meteor?'meteor outcrop · ':target.large?'large outcrop · ':'')+names[target.type]+' · '+fmt(target.remaining)+' left'));button.textContent=button.dataset.status;$('objective').textContent=nextGoal();renderGoalCard();renderResRail();let fieldAvailable=!!target&&!target.meteor&&!target.rare&&unlocked(target.type);$('node-toggle').hidden=!fieldAvailable||innerWidth>=650;$('node-toggle').setAttribute('aria-expanded',String(nodePanel));$('node-toggle').textContent=nodePanel?'Hide field connection':'Field connection · details';$('node-buy').hidden=!fieldAvailable||(innerWidth<650&&!nodePanel);if(target&&!target.meteor){let c=nodeCost(target);$('node-buy').disabled=!!target.connected||!canPayNetwork(c,target.region);(()=>{const t=target.type,done=deposits.filter(d=>d.type===t&&d.connected).length,all=deposits.filter(d=>d.type===t).length;costButton($('node-buy'),target.connected?names[t]+' field connected \u00b7 '+done+' of '+all+' \u00b7 '+bonus(t).toFixed(2)+'\u00d7 output':'Connect '+names[t]+' field \u00b7 '+done+' of '+all+' connected',target.connected?null:c,target.connected?'':'Wiring \u00b7 drawn from anywhere in your network',true)})()}updateWaterUI();updateDiscoveryUI()}
$('base-toggle').onclick=()=>{if(hudPanel==='projects'){hudPanel='';basePanel=false}else{bankCargo();saveGame();openBuildPanel(buildTab)}mining=false;updateUI()};
// A route node is wiring, not a structure: it links one field into the network
// your ship already flies. Its cost is the field's own mineral plus aluminum,
// and aluminum is mined on Ferrix alone - so paying for it out of the field's
// own world meant no field anywhere else could ever be connected. It draws on
// the whole network, nearest world first.
function planNetworkPurchase(cost,home){
 const n=names.length;
 const fromWorlds=new Map(),short=Array(n).fill(0),fromLegacy=Array(n).fill(0);
 const take=(b,i,amount)=>{
  if(amount<=1e-8)return 0;
  if(!fromWorlds.has(b))fromWorlds.set(b,Array(n).fill(0));
  fromWorlds.get(b)[i]+=amount;return amount;
 };
 let ok=true;
 const order=[home,...regions.map((_,b)=>b).filter(b=>b!==home)];
 for(let i=0;i<n;i++){
  let need=cost[i]||0;if(need<=0)continue;
  const legacy=Math.min(need,store[i]||0);
  if(legacy>0){fromLegacy[i]=legacy;need-=legacy}
  if(need>1e-8){
   const rest=order.slice(1).sort((a,b2)=>localRaw(b2,i)-localRaw(a,i));
   for(const b2 of [order[0],...rest]){
    if(need<=1e-8)break;
    need-=take(b2,i,Math.min(need,localRaw(b2,i)));
   }
  }
  if(need>1e-8){short[i]=Math.ceil(need);ok=false}
 }
 const fromLocal=Array(n).fill(0);
 for(const [,amounts] of fromWorlds)for(let i=0;i<n;i++)fromLocal[i]+=amounts[i];
 return {kind:'raw',scope:'network',body:home,cost:Array.from({length:n},(_,i)=>cost[i]||0),
  fromLocal,fromLegacy,fromWorlds:[...fromWorlds].map(([b,amounts])=>({body:b,amounts})),
  missing:short,ok,committed:false,
  localTotal:fromLocal.reduce((a,b)=>a+b,0),legacyTotal:fromLegacy.reduce((a,b)=>a+b,0)};
}
const canPayNetwork=(cost,home)=>planNetworkPurchase(cost,home).ok;
function payNetwork(cost,home,label){
 const plan=planNetworkPurchase(cost,home);
 if(!plan.ok)return null;
 commitLocalPurchase(plan,label);
 return plan;
}
const missingNetwork=(cost,home)=>planNetworkPurchase(cost,home).missing;
function nodeCost(d){let c=Array(names.length).fill(0),n=deposits.filter(x=>x.connected&&x.region===d.region).length,v=Math.ceil(220*Math.pow(1.55,n));c[d.type]+=v;c[0]+=Math.ceil(v*.6);return c}
function connectField(d,free=false){if(!d||d.meteor||d.rare||d.connected||(!free&&(!unlocked(d.type)||!canPayNetwork(nodeCost(d),d.region))))return;let path=botRoute(d);if(!path)return;/* LOCAL: paid by the planet the field sits on */if(!free)payNetwork(nodeCost(d),d.region,'Field '+deposits.indexOf(d)+' connection');d.connected=true;let post=cyl(.09,.13,1.6,colors[d.type],d.g,1,.8,0);let lamp=mesh(new THREE.SphereGeometry(.17,8,6),colors[d.type],d.g);lamp.position.set(1,1.65,0);lamp.material=mat(colors[d.type],true);if(!free){toast('Route Node linked to ship · '+names[d.type]+' output increased');saveGame()}}
$('node-buy').onclick=()=>connectField(target);
function assemblyStage(){let p=1-buildTime/Math.min(900,30*Math.pow(1.55,pendingType));return p<.25?'Chassis':p<.5?'Wheels':p<.8?'Body & tools':'Powering up'}
function animateConstruction(dt){
let dock=assemblers[assemblyBody];
if(buildTime>0){if(!assemblyPreview||previewType!==pendingType||assemblyPreview.g.parent!==dock){if(assemblyPreview){assemblyPreview.g.removeFromParent();for(let child of assemblyPreview.g.children)child.geometry?.dispose()}assemblyPreview=robot(colors[pendingType]);dock.add(assemblyPreview.g);assemblyPreview.g.position.set(0,.4,0);previewType=pendingType}assemblyPreview.g.visible=true;let p=1-buildTime/Math.min(900,30*Math.pow(1.55,pendingType));assemblyPreview.g.children.forEach((part,i)=>{let threshold=part===assemblyPreview.body?0:assemblyPreview.wheels.includes(part)?.25:(i===1||i===2)?.8:.5;part.visible=p>=threshold;if(part.visible)part.scale.setScalar(Math.min(1,.15+(p-threshold)*10))});assemblyPreview.g.rotation.y=Math.sin(time*.8)*.15;
}else if(assemblyPreview)assemblyPreview.g.visible=false;
for(let i=buildEffects.length-1;i>=0;i--){let e=buildEffects[i];e.remaining-=dt;e.part.scale.setScalar(Math.min(1,1-e.remaining/e.total));if(e.remaining<=0)buildEffects.splice(i,1)}
}
// Meteor rewards are separate from permanent fields and helper assignments.
const meteorRocks=[];let meteorWeather={next:120,bonus:0,body:0,pending:0,gap:0};
function meteorSpot(body){for(let i=0;i<100;i++){let a=rand()*Math.PI*2,r=8+rand()*10,n=offsetNormal(player.n,Math.cos(a)*r,Math.sin(a)*r);if(distance(n,regions[body].landing)<7||!canStand(n,body)||deposits.some(d=>d.region===body&&distance(n,d.n)<5)||meteorRocks.some(d=>d.region===body&&distance(n,d.n)<5))continue;let safe=true;for(let j=0;j<8;j++)if(!canStand(offsetNormal(n,Math.cos(j*Math.PI/4)*2,Math.sin(j*Math.PI/4)*2),body)||Math.abs(surface(offsetNormal(n,Math.cos(j*Math.PI/4)*2,Math.sin(j*Math.PI/4)*2))-surface(n))>.45)safe=false;if(safe)return n}return null}
function makeMeteor(n,body,type,remaining=120,age=0){let g=new THREE.Group();g.position.copy(ground(n,0,body));g.quaternion.setFromUnitVectors(UP,n);worlds[body].details.add(g);let shell=new THREE.Group();g.add(shell);let b=mesh(new THREE.DodecahedronGeometry(1.5,0),'#615c59',shell);let tail=mesh(new THREE.ConeGeometry(.6,5,7),'#ffbc70',shell);tail.position.y=3;tail.material=mat('#ffbc70',true);const ore=buildOre(g,type,n.x*97,n.z*97,false);cacheOre({ore});for(const m of ore)m.visible=false;let ring=mesh(new THREE.TorusGeometry(1.8,.05,5,40),'#ffe6a3',g);ring.rotation.x=Math.PI/2;ring.position.y=.2;ring.material=mat('#ffe6a3',true);let sparkles=[];for(let i=0;i<6;i++){let star=mesh(new THREE.OctahedronGeometry(.1,0),'#fff3b0',g);star.material=mat('#fff3b0',true);sparkles.push(star)}let pieces=[];for(let i=0;i<5;i++){let piece=mesh(new THREE.DodecahedronGeometry(.45,0),'#756b61',g);pieces.push(piece)}let d={meteor:true,n:n.clone(),region:body,type,g,shell,tail,ore,ring,sparkles,pieces,remaining,total:120,readyAt:0,seen:true,worked:false,age,landed:age>=3};meteorRocks.push(d);return d}
function tickMeteors(dt){
if(!document.hidden){meteorWeather.bonus=Math.max(0,meteorWeather.bonus-dt);if(!flight&&!watchConstruction){if(meteorWeather.pending){meteorWeather.gap-=dt;if(meteorWeather.gap<=0){let body=meteorWeather.body;if(body===activeRegion&&meteorRocks.filter(d=>d.region===body&&d.remaining>0).length<6){let n=meteorSpot(body),types=(regions[body].minerals.filter(unlocked)).filter(t=>t!==OBSIDIAN);if(n&&types.length)makeMeteor(n,body,types[Math.floor(rand()*types.length)])}meteorWeather.pending--;meteorWeather.gap=2.5;saveGame()}}else{meteorWeather.next-=dt;if(meteorWeather.next<=0&&!isStation(activeRegion)){meteorWeather={next:240+rand()*180,bonus:60,body:activeRegion,pending:3,gap:0};telemetry.event('meteor shower',regions[activeRegion].name);toast('Meteor shower! Watch for sparkling mineral outcrops · ×2 hand mining for 60s');saveGame()}}}}
for(let i=meteorRocks.length-1;i>=0;i--){let d=meteorRocks[i];d.g.scale.lerp(new THREE.Vector3(1,1,1),Math.min(1,dt*8));if(!document.hidden)d.age+=dt;let t=Math.min(1,d.age/2);d.shell.visible=d.age<2;d.shell.position.y=.8+22*(1-t)*(1-t);d.shell.rotation.y+=dt*2;for(let [j,p] of d.pieces.entries()){let breakTime=Math.max(0,Math.min(1,d.age-2));p.visible=d.age>=2&&d.age<3;p.position.set(Math.cos(j*1.257)*breakTime*2,.8+Math.sin(breakTime*Math.PI),Math.sin(j*1.257)*breakTime*2);p.scale.setScalar(1-breakTime*.8)}if(d.age>=3&&!d.landed){d.landed=true;d.oreFill=undefined;telemetry.count('meteor_outcrops_landed');if(d.region===activeRegion){sound(180,.2);toast('Meteor outcrop · '+names[d.type]+' · follow the sparkles')}saveGame()}if(d.landed)showOre(d);else for(const m of d.ore)m.visible=false;for(let [j,m] of d.sparkles.entries()){m.visible=d.landed&&d.remaining>0;let a=time*1.3+j*Math.PI/3;m.position.set(Math.cos(a)*1.5,.8+(time*.8+j*.4)%2.5,Math.sin(a)*1.5);m.scale.setScalar(.5+.5*Math.sin(time*4+j)**2)}d.ring.visible=d.landed&&d.remaining>0;// On the dark Vesper planets the outcrop throws off real sparks, so the glowing
 // patch it sits in reads as a twinkle rather than a flat pool of light.
 if(d.landed&&d.remaining>0&&d.region===activeRegion&&regions[activeRegion].dark&&rand()<dt*4)burst(ground(d.n,.9+rand()*1.3,d.region),'#fff3b0',1);if(d.remaining<=0){d.g.removeFromParent();d.g.traverse(o=>o.geometry?.dispose());meteorRocks.splice(i,1)}}
let available=meteorRocks.filter(d=>d.region===activeRegion&&d.remaining>0);$('meteor-status').hidden=!meteorWeather.bonus&&!available.length&&!meteorWeather.pending;$('meteor-status').textContent=meteorWeather.bonus>0?'Meteor shower · ×2 hand mining · '+Math.ceil(meteorWeather.bonus)+'s':available.length+' sparkling meteor outcrop'+(available.length===1?'':'s')+' to mine';
}
function restoreMeteors(saved){if(!saved||typeof saved!=='object')return;let w=saved.weather;if(w&&['next','bonus','body','pending','gap'].every(k=>Number.isFinite(w[k]))&&regions[w.body])meteorWeather={next:THREE.MathUtils.clamp(w.next,0,420),bonus:THREE.MathUtils.clamp(w.bonus,0,60),body:w.body,pending:THREE.MathUtils.clamp(Math.floor(w.pending),0,3),gap:THREE.MathUtils.clamp(w.gap,0,2.5)};for(let d of (Array.isArray(saved.rocks)?saved.rocks:[]).slice(0,18)){if(!regions[d.body]||!regions[d.body].minerals.includes(d.type)||d.type===OBSIDIAN||!Array.isArray(d.n)||d.n.length!==3||!d.n.every(Number.isFinite)||Math.hypot(...d.n)<.9||!Number.isFinite(d.remaining)||d.remaining<=0||d.remaining>120)continue;makeMeteor(new THREE.Vector3(...d.n).normalize(),d.body,d.type,d.remaining,3)}}

function loop(now){let telemetryDt=Math.max(0,(now-last)/1000),dt=Math.min(telemetryDt,.045);last=now;time+=dt;
yaw+=(targetYaw-yaw)*(1-Math.exp(-dt*8));zoom+=(targetZoom-zoom)*(1-Math.exp(-dt*6));
let cameraBack=back.clone().applyAxisAngle(player.n,yaw),right=new THREE.Vector3().crossVectors(player.n,cameraBack).normalize();
let ix=(keys.d||keys.arrowright?1:0)-(keys.a||keys.arrowleft?1:0)+stick.x,iz=(keys.s||keys.arrowdown?1:0)-(keys.w||keys.arrowup?1:0)+stick.y;if(flight){ix=0;iz=0;vel.set(0,0)}let len=Math.hypot(ix,iz);if(len>1){ix/=len;iz/=len}vel.lerp(new THREE.Vector2(ix*5,iz*5),1-Math.exp(-dt*13));if(len>.1){watchConstruction=false;mining=false;mineProgress=0;stillTime=0;pausedDeposit=null}let travel=right.clone().multiplyScalar(vel.x).addScaledVector(cameraBack,vel.y);if(!flight&&isFrozenBody(activeRegion)){const gustV=windPush(player.n,activeRegion);if(gustV&&!mining)travel.add(gustV);}if(!flight)move(player,travel,travel.length()*dt,dt);
tickMeteors(dt);let p=player.g.position,closest=null,best=1;for(let d of [...deposits,...meteorRocks.filter(d=>d.landed&&d.remaining>0)]){let reach=d.lava?d.lava.r+2.8:2.8;let dist=!flight&&sameSurface(d.region,activeRegion)&&regionOpen(d.region)?distance(player.n,d.n):Infinity;let score=dist/reach;if(score<best){best=score;closest=d}if(!d.seen&&dist<6&&(!darkBody(activeRegion)||vesperIlluminated(d.n))){d.seen=true;telemetry.event('field seen',String(deposits.indexOf(d)),true);toast(names[d.type]+' deposit discovered');sound(800,.15);if(d.type===AETHERITE&&!aetherFound){aetherFound=true;telemetry.event('aetherite formation found',String(deposits.indexOf(d)),true);toast('Aetherite Formation \u00b7 Extraction Tool recipe added to the workshop');saveGame()}}d.ring.visible=d.meteor?d.remaining>0:dist<2.8;if(!d.meteor)d.ring.material=mat(colors[d.type],true)}if(target!==closest){nodePanel=false;mining=false;mineProgress=0;stillTime=0;pausedDeposit=null}target=closest;
if(len<.1&&vel.length()<.3){stillTime+=dt}else stillTime=0;
if(!mining&&target&&target!==pausedDeposit&&stillTime>=.25&&unlocked(target.type)&&!aetherBlocked(target)&&!iceBlocked(target)&&target.remaining>0&&cargo.reduce((a,b)=>a+b,0)<capacity&&!(basePanel&&nearBase())&&!flight&&!investigating&&!watchConstruction&&!nearBase()){mining=true;mineProgress=0;}
if(mining&&target&&target.remaining>0&&unlocked(target.type)&&!aetherBlocked(target)&&!iceBlocked(target)){mineProgress+=dt;player.forward.copy(target.n).projectOnPlane(player.n).normalize();pose(player,dt);player.arm.rotation.x=Math.sin(time*40)*.3;player.bit.rotation.y+=dt*30;if(rand()<dt*18)burst(ground(target.n,.8),colors[target.type],2);if(mineProgress>=digTimes[target.type]){let boost=meteorWeather.bonus>0?2:1,baseAmount=Math.min(target.remaining,(target.meteor||target.large?10:yields[target.type])*(moduleCount>=6?1.5:1)),amount=Math.min(baseAmount*boost,capacity-cargo.reduce((a,b)=>a+b,0));cargo[target.type]+=amount;recordGain(target.meteor?'meteor':'dug',names[target.type],amount);telemetry.count('mining_strikes');telemetry.event(target.meteor?'meteor mined':'field mined',target.meteor?names[target.type]:String(deposits.indexOf(target)),true);target.remaining=Math.max(0,target.remaining-amount/boost);touchField(target);if(target.remaining===0){telemetry.count(target.meteor?'meteor_outcrops_cleared':'fields_cleared');if(!target.meteor)telemetry.count('field_'+deposits.indexOf(target)+'_cleared');mining=false;toast(target.meteor?'Meteor outcrop collected':'Field cleared · begins regrowing in '+REGEN_DELAY+'s')}mineProgress=0;target.g.scale.setScalar(.91);if(!target.worked){target.worked=true;cyl(.035,.035,1.3,'#d9dabb',target.g,1,.65,0);let lamp=mesh(new THREE.SphereGeometry(.12,8,6),colors[target.type],target.g);target.lamp=lamp;lamp.position.set(1,1.35,0);lamp.material=mat(colors[target.type],true)}burst(ground(player.n,1),colors[target.type],6);sound(480+target.type*140,.13);if(cargo.reduce((a,b)=>a+b,0)>=capacity){mining=false;toast('Cargo full · follow the ship compass home')}}}else player.arm.rotation.x=0;
for(let d of deposits){if(!d.lava&&d.remaining<d.total&&Date.now()>=d.readyAt)d.remaining=Math.min(d.total,d.remaining+regenRate(d)*dt);showOre(d);if(d.lamp)d.lamp.visible=d.remaining>0;d.g.scale.lerp(new THREE.Vector3(1,1,1),dt*8);}player.cargo.scale.y=1+cargo.reduce((a,b)=>a+b,0)/capacity*.8;
if(nearBase()&&cargo.some(n=>n>0)){mining=false;unloadClock+=dt;if(unloadClock>.065){unloadClock=0;let i=cargo.findIndex(n=>n>0);let transfer=Math.min(cargo[i],24);cargo[i]-=transfer;localDeposit(activeRegion,i,transfer);burst(ground(player.n,1),colors[i],2,ground(localBase(),2));sound(700+i*100,.055);if(!cargo.some(n=>n>0))toast('Cargo secured in ship storage')}}
if(buildTime>0){buildTime=Math.max(0,(buildEndsAt-Date.now())/1000);if(assemblyBody===activeRegion&&rand()<dt*12)burst(assemblers[assemblyBody].position.clone(),'#d6f58d',3);if(buildTime<=0){assembler.scale.y=1;spawnBot();telemetry.event('first helper completed',names[pendingType],true);saveGame()}}
animateConstruction(dt);
for(let bot of workers){let endpoint=bot.path[bot.index],dist=distance(bot.n,endpoint);const goalN=bot.phase==='well'&&bot.well?bot.well.n:bot.site.n;const atField=bot.phase!=='home'&&bot.index>=bot.path.length-1&&distance(bot.n,goalN)<2.3;if(dist>.12&&!atField){const was=bot.n.clone();move(bot,endpoint.clone().projectOnPlane(bot.n),Math.min(helperSpeed()*dt,dist),dt);if(distance(was,bot.n)>1e-5)bot.stuck=0;else if((bot.stuck=(bot.stuck||0)+dt)>12){bot.stuck=0;let bi=bot.index,bd=Infinity;bot.path.forEach((n,i)=>{const d=distance(bot.n,n);if(d<bd){bd=d;bi=i}});bot.index=bi;initRobot(bot,bot.path[bi])}}else if(bot.phase!=='home'&&bot.index<bot.path.length-1){bot.index++}else if(bot.phase==='home'&&bot.index>0){bot.index--}else{
// Arrived at the next field mid-trip. Swap in its pad route so a later run home
// walks a real path, keep the cargo gathered so far, and get back to digging.
if(bot.phase==='hop'){bot.path=botRoute(bot.site);bot.index=bot.path.length-1;bot.phase='out';bot.wait=0;continue}
// Filled at the spring: carry it to the pool this helper works.
if(bot.phase==='well'){
 bot.wet=1;setBotCarry(bot,true);
 if(bot.site.region===activeRegion){burst(ground(bot.n,.7),WATER_BRIGHT,8);sound(620,.2)}
 const back=gridRoute(bot.site.region,bot.n,bot.site.n);
 if(back&&back.length){bot.path=back;bot.index=0;bot.phase='pour'}
 else{bot.path=botRoute(bot.site)||bot.path;bot.index=Math.max(0,bot.path.length-1);bot.phase='out'}
 bot.wait=0;continue;
}
// Back at the pool carrying water: tip it in and wait for the melt to cool.
if(bot.phase==='pour'){
 if(bot.wet&&botPour(bot.site.lava)){bot.wet=0;setBotCarry(bot,false)}
 bot.path=botRoute(bot.site)||bot.path;
 bot.index=Math.max(0,bot.path.length-1);
 bot.phase='out';bot.wait=0;continue;
}
bot.wait+=dt;let drew=0;if(bot.phase==='out'){drew=drawFromField(bot.site,Math.min(50-bot.accrued,rate(bot.type)*dt));bot.accrued+=drew;bot.cargo.scale.y=1+bot.accrued/50;const look=(bot.phase==='well'&&bot.well?bot.well.n:bot.site.n).clone().projectOnPlane(bot.n);if(look.lengthSq()>1e-8){bot.forward.copy(look.normalize());pose(bot,dt)}}if(drew>0)bot.arm.rotation.x=Math.sin(time*25)*.25;else bot.arm.rotation.x=Math.sin(time*1.5)*.05;   // idle: waiting on the field
// The pad is only for a full load. A spent field sends the helper straight to the
// next one, cargo and all; if every field is dry it waits here and looks again.
let go=bot.phase==='home'?bot.wait>.8:bot.accrued>=50;
if(!go&&bot.phase==='out'&&bot.site.remaining<=0&&bot.wait>.8){bot.wait=0;
 const pool=bot.site.lava;
 if(pool){
  if(bot.accrued>=LAVA_HAUL)go=true;
  else if(pool.state==='molten'){
   if(bot.wet){if(botPour(pool)){bot.wet=0;setBotCarry(bot,false)}}
   else{
    const well=nearestSpring(bot.site.region,bot.n);
    const path=well&&gridRoute(bot.site.region,bot.n,well.n);
    if(path&&path.length){bot.well=well;bot.path=path;bot.index=0;bot.phase='well'}
    else if(bot.accrued>0)go=true;   // no spring it can reach: bank what it has
   }
  }
  // cooling, obsidian forming, or regenerating: stand by, the pool is working
 }else{
  const to=nextSite(bot),hop=to&&to!==bot.site?fieldRoute(bot.site,to):null;
  if(hop&&botRoute(to)){bot.site=to;bot.path=hop;bot.index=0;bot.phase='hop'}
  else if(to)go=true;   // no walkable hop: fall back to the pad rather than stall
 }
}
if(go){bot.wait=0;if(bot.phase==='out'){bot.phase='home';bot.index=Math.max(0,bot.path.length-2);bot.cargo.scale.y=2;if(bot.site.region===activeRegion)burst(ground(bot.n,1),colors[bot.type],5);if(!bot.site.worked){bot.site.worked=true;cyl(.04,.04,1.3,colors[bot.type],bot.site.g,1,.65,0)}}else{bot.cargo.scale.y=1;let delivery=bot.accrued;if(delivery>0){localDeposit(bot.site.region,bot.type,delivery);recordGain('robots',names[bot.type],delivery);telemetry.count('helper_deliveries');delivered+=delivery;bot.accrued=0;if(bot.site.region===activeRegion)burst(ground(bot.n,1),colors[bot.type],6,ground(regions[bot.site.region].landing,2));if(bot.site.region===activeRegion)sound(520+bot.type*90,.15)}
// Back to work: the field it left if it has refilled, otherwise the best one open now.
const site=bot.site.remaining>0?bot.site:nextSite(bot),path=site&&site!==bot.site?botRoute(site):null;
if(path){bot.site=site;bot.path=path}
if(site||bot.site.lava||isFrozenBody(bot.site.region)){bot.phase='out';bot.index=1}}}}}

let region=regions[activeRegion].name;if(region!==currentRegion){currentRegion=region;document.querySelector('#region h1').textContent=region;if(!visited.has(region)){visited.add(region);$('discovery').textContent='DISCOVERED · '+region.toUpperCase();$('discovery').style.opacity=1;discoveryUntil=time+3;sound(950,.3)}}document.querySelector('#region>span').textContent=[...visited].filter(v=>v!==regions[ORBITAL].name).length+' / '+(regions.length-1)+' BODIES VISITED';
for(let i=particles.length-1;i>=0;i--){let q=particles[i];q.life-=dt;if(q.to)q.m.position.lerp(q.to,dt*6);else{q.v.addScaledVector(q.m.position.clone().normalize(),-dt*8);q.m.position.addScaledVector(q.v,dt)}q.m.rotation.x+=dt*4;q.m.scale.setScalar(Math.max(.01,q.life));if(q.life<=0){scene.remove(q.m);q.m.geometry.dispose();particles.splice(i,1)}}beacon.scale.setScalar(1+Math.sin(time*3)*.2);if(time>toastUntil)$('toast').style.opacity=0;if(time>discoveryUntil)$('discovery').style.opacity=0;
// Parallel-transported camera basis has no latitude seam and no pole singularity.
cameraBack.copy(back).applyAxisAngle(player.n,yaw);
{const want=p.length(),diff=want-camHeight;
 if(!camHeight||Math.abs(diff)>6)camHeight=want;
 else camHeight+=diff*(1-Math.exp(-dt*(CAM_SETTLE+Math.min(14,Math.max(0,Math.abs(diff)-CAM_BUMP)*11))));
 camFollow.copy(p).multiplyScalar(camHeight/(want||1));}viewBlend+=((planetView?1:0)-viewBlend)*(1-Math.exp(-dt*5));let mobile=innerWidth<650?1.38:1;let followTarget=camFollow.clone().multiplyScalar(1-viewBlend),desired=camFollow.clone().addScaledVector(player.n,zoom*.76*mobile).addScaledVector(cameraBack,zoom*.8*mobile);camera.position.copy(desired);camera.up.copy(player.n);camera.lookAt(followTarget);camera.position.add(worlds[activeRegion].center);camera.lookAt(followTarget.clone().add(worlds[activeRegion].center));if(watchConstruction){let n=assemblyBody===0?normalAt(-.7,8):regions[assemblyBody].landing,tangent=new THREE.Vector3(0,0,1).projectOnPlane(n).normalize(),focus=assemblers[assemblyBody].position.clone().addScaledVector(n,1).add(worlds[assemblyBody].center);camera.position.copy(focus).addScaledVector(n,4.4).addScaledVector(tangent,6.2);camera.up.copy(n);camera.lookAt(focus)}
if(flight){let t=Math.min(1,(Date.now()-flight.start)/8000),v=flight.curve.getPoint(t),dir=flight.curve.getTangent(t).normalize();scout.position.copy(v);scout.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),dir);scout.visible=true;camera.position.copy(v).add(new THREE.Vector3(10,8,17));camera.up.set(0,1,0);camera.lookAt(v.clone().addScaledVector(dir,4));$('flight-status').textContent=(t<.2?'Launching':t>.8?'Landing':'In transit')+' · '+regions[flight.to].name;if(t>=1)finishFlight()}else{scout.visible=true;scout.position.copy(worldPoint(offsetNormal(localBase(),-2.8,0),activeRegion,.8));scout.quaternion.setFromUnitVectors(UP,localBase())}

let dark=!!regions[watchConstruction?assemblyBody:activeRegion].dark;sun.intensity=3.3;rim.intensity=1.6;scene.children.find(o=>o.isHemisphereLight).intensity=2.4;scene.background.set(dark?'#000000':'#10212e');updateVesperLighting(dark);scene.fog.color.copy(scene.background);
// A light follows the local sky, so the far hemisphere stays readable.
let viewBody=watchConstruction?assemblyBody:activeRegion,skyNormal=watchConstruction?assemblers[assemblyBody].position.clone().normalize():player.n;sun.position.copy(skyNormal).multiplyScalar(55).addScaledVector(cameraBack,18).addScaledVector(right,-22);sun.position.add(worlds[viewBody].center);sun.target.position.copy(worlds[viewBody].center);rim.position.copy(skyNormal).multiplyScalar(20).addScaledVector(cameraBack,-40);rim.position.add(worlds[viewBody].center);scene.children.find(o=>o.isHemisphereLight).position.copy(skyNormal);
// Rocks are just rocks: they no longer duck out of the way of the camera.

let home=localBase().clone().projectOnPlane(player.n),bearing=Math.atan2(home.dot(right),-home.dot(cameraBack));$('home-arrow').style.transform='rotate('+bearing+'rad)';$('home-distance').textContent=(activeRegion===0?'Ship':'Scout landing pad')+' · '+Math.round(distance(player.n,localBase()))+' m';
{// Only worth pointing at while something is landing there to watch.
const spot=shippingReady()&&cargoRun&&cargoRun.to===activeRegion?cargoPadAt(activeRegion):null;
 const way=$('cargo-way');
 const show=!!spot&&!flight&&!watchConstruction&&distance(player.n,spot)>5.2;
 way.hidden=!show;
 if(show){const to=spot.clone().projectOnPlane(player.n);
  $('cargo-way-arrow').style.transform='rotate('+Math.atan2(to.dot(right),-to.dot(cameraBack))+'rad)';
  $('cargo-way-distance').textContent='Cargo pad \u00b7 '+Math.round(distance(player.n,spot))+' m';}}
{const t=!flight&&!watchConstruction?goalTarget():null,way=$('goal-way'),far=t?distance(player.n,t.n):0;
 way.hidden=!(t&&far>3.2);
 if(!way.hidden){const to=t.n.clone().projectOnPlane(player.n);
  $('goal-way-arrow').style.transform='rotate('+Math.atan2(to.dot(right),-to.dot(cameraBack))+'rad)';
  $('goal-way-distance').textContent=names[t.type]+' · '+Math.round(far)+' m';}}
{const g=goalInfo,why=$('home-why');let line='';
 if(g&&!flight&&!watchConstruction&&!nearBase())for(let i=0;i<g.cost.length;i++)
  if(g.cost[i]>=1&&cargo[i]>=1){line='Bring '+fmt(Math.min(cargo[i],Math.ceil(g.cost[i])))+' '+names[i].toLowerCase()+' to the ship';break}
 why.hidden=!line;if(line&&why.textContent!==line)why.textContent=line;}
if(!document.hidden){let full=cargo.reduce((a,b)=>a+b,0)>=capacity;if(full&&!wasPackFull)telemetry.count('pack_full_episodes');wasPackFull=full;let activity=flight?'shuttle':watchConstruction?'watching construction':basePanel&&nearBase()?'workshop':investigating?'investigating':nearBase()?'at ship':mining?'mining':len>.1?'moving':target?.remaining===0?'beside depleted field':'idle';(playClockRunning=playing(activity))
 ?telemetry.tick(telemetryDt,flight?'In transit':regions[activeRegion].name,activity,mining&&target?names[target.type]:null)
 :telemetry.away(telemetryDt);telemetryPoll+=dt;if(telemetryPoll>=.5){telemetryPoll=0;checkAffordability()}}
saveClock+=dt;if(saveClock>=10){saveClock=0;saveGame()}updateInvestigations(dt);tickSmelter(dt);tickSolarPlacement(dt);tickPadPlacement(dt);tickGiant(dt);tickPyrrha(dt);tickTheraxis(dt);tickIgnaraSea(dt);tickWind(dt,activeRegion);tickSnow(dt);tickTorches(dt);tickTorchRefuel(dt);tickStokers(dt);tickIce(dt);tickCargo(dt);tickSalvage(dt);svPill();warmNav();if(solarPanel)solarPanel.userData.lamp.material=mat(smeltBusy()?'#eaff9a':'#d6f58d',true);uiClock+=dt;if(uiClock>.15){updateUI();uiClock=0}for(let i=0;i<regions.length;i++)worlds[i].details.visible=sameSurface(i,watchConstruction?assemblyBody:activeRegion);$('game').dataset.mode=flight?'flight':watchConstruction?'assembly':'play';renderer.render(scene,camera);requestAnimationFrame(loop)}
const discoveries=[{name:'The long sleeper',x:-21,z:8,text:['A curved rib, weathered out of the stone.','The joints suggest this creature supported its own weight.','Mineral bands cross the bones. This animal predates the surrounding rock.']},{name:'Glass-root colony',x:24,z:-13,text:['The branches follow cracks rather than sunlight.','Each fork contains a thin seam of translucent mineral.','An old growth pattern, preserved as stone. No sign of recent activity.']},{name:'Southward impressions',x:-18,z:38,text:['A line of impressions runs beneath the surface.','The spacing changes as the ancient ground steepens.','A trail, not a random fracture. Something crossed this place long ago.']}];
let nearDiscovery=null,investigating=false,investigationProgress=0;
for(let d of discoveries){d.n=normalAt(d.x,d.z);d.read=0;d.logged=false;d.g=new THREE.Group();d.g.position.copy(ground(d.n,.05));d.g.quaternion.setFromUnitVectors(UP,d.n);scene.add(d.g);box(.5,.15,.6,'#d9d4b8',d.g,0,.1,0);d.parts=[];for(let i=0;i<3;i++){let group=new THREE.Group();d.g.add(group);for(let j=0;j<3;j++){let bone=box(.17,.14,.8,'#d9d4b8',group,(i-1)*.7,.1,(j-1)*.35);bone.rotation.y=(j-1)*.4}group.visible=false;d.parts.push(group)}}
const caches=[normalAt(-17,11),normalAt(22,17),normalAt(-23,-22)].map((n,i)=>{let g=mesh(new THREE.BoxGeometry(.8,.5,.65),'#b2c6a8');g.position.copy(ground(n,.3));g.quaternion.setFromUnitVectors(UP,n);g.visible=false;return{n,g,taken:false,i}});
function updateDiscoveryUI(){nearDiscovery=discoveries.find(d=>!flight&&regionIndex(d.n)===activeRegion&&distance(player.n,d.n)<3)??null;let cache=moduleCount>=5?caches.find(c=>!c.taken&&!flight&&regionIndex(c.n)===activeRegion&&distance(player.n,c.n)<3):null;$('investigate').hidden=!nearDiscovery&&!cache;$('log-find').hidden=!nearDiscovery||nearDiscovery.logged;if(cache){$('investigate').textContent='Recover supply cache';$('investigate').disabled=false}else if(nearDiscovery){$('investigate').disabled=nearDiscovery.read>=3;$('investigate').textContent=nearDiscovery.read>=3?'Investigation complete':investigating?'Uncovering · '+Math.floor(investigationProgress/2.2*100)+'%':'Uncover '+nearDiscovery.name+' · '+nearDiscovery.read+'/3'}{const sp=salvagePrompt();if(sp){$('investigate').hidden=false;$('investigate').disabled=false;if($('investigate').textContent!==sp.label)$('investigate').textContent=sp.label}}$('journal-text').textContent=discoveries.filter(d=>d.logged).map(d=>d.name+' ('+d.read+'/3)\n'+d.text.slice(0,d.read).join('\n')).join('\n\n')||'Log a discovery in the field to keep its location and findings.';for(let c of caches)c.g.visible=moduleCount>=5&&!c.taken}
$('log-find').onclick=()=>{if(!nearDiscovery)return;nearDiscovery.logged=true;toast('Discovery logged · return whenever you like');saveGame()};
$('investigate').onclick=()=>{{const sp=salvagePrompt();if(sp){sp.go();return}}let cache=moduleCount>=5?caches.find(c=>!c.taken&&!flight&&regionIndex(c.n)===activeRegion&&distance(player.n,c.n)<3):null;if(cache){cache.taken=true;localDeposit(activeRegion,0,600);localDeposit(activeRegion,3,250);recordGain('cache',names[0],600);recordGain('cache',names[3],250);telemetry.count('caches_opened');toast('Supply cache · 600 aluminum + 250 titanium');saveGame();return}if(!nearDiscovery||nearDiscovery.read>=3)return;nearDiscovery.logged=true;investigating=!investigating;investigationProgress=0;mining=false};
function updateInvestigations(dt){if(!investigating)return;if(!nearDiscovery||vel.length()>.3){investigating=false;investigationProgress=0;return}investigationProgress+=dt;if(investigationProgress>=2.2){let d=nearDiscovery;d.parts[d.read].visible=true;toast(d.text[d.read]);d.read++;telemetry.event('investigated',d.name+' · point '+d.read,true);investigating=false;investigationProgress=0;sound(800,.3);saveGame()}}
let saveBlocked=false;
function saveGame(){if(saveBlocked)return;try{localStorage.setItem(SAVE_KEY,JSON.stringify({version:1,worldRevision:9,vesperLights:vesperLights.map(l=>({n:l.n.toArray(),body:l.body})),meteors:{weather:meteorWeather,rocks:meteorRocks.filter(d=>d.remaining>0).map(d=>({n:d.n.toArray(),body:d.region,type:d.type,remaining:d.remaining}))},telemetry:telemetry.data,activeRegion,at:Date.now(),store,cargo,levels,drill,moduleCount,delivered,n:player.n.toArray(),back:back.toArray(),yaw,targetZoom,fields:deposits.map(d=>({remaining:d.remaining,total:d.total,readyAt:d.readyAt})),seen:deposits.map(d=>d.seen),connected:deposits.map(d=>!!d.connected),visited:[...visited],discoveries:discoveries.map(d=>({read:d.read,logged:d.logged})),caches:caches.map(c=>c.taken),workers:workers.map(w=>({type:w.type,site:deposits.indexOf(w.site),n:w.n.toArray(),index:w.index,phase:w.phase,wait:w.wait,accrued:w.accrued,wet:w.wet?1:0})),job:buildTime>0?{type:pendingType,site:deposits.indexOf(pendingRoute.site),remaining:Math.max(0,(buildEndsAt-Date.now())/1000)}:null,smelter:{built:smelterState.built,remaining:smelterState.remaining,output:smelterState.output,progress:smelterState.progress},ingots,aluminumLifetime,researchEndsAt,researchDone,smelterHelpSeen,solarEndsAt,solarDone,solar:{built:solarState.built,body:solarState.body,x:solarState.x,z:solarState.z},offlineLevel,motorLevel,specialDrill,drillTipEndsAt,aetherTool,aetherToolEndsAt,aetherFound,formations:formations.map(f=>({body:f.body,broken:f.broken,hp:f.hp,readyAt:f.readyAt,stashClaimed:f.stashClaimed})),drops:drops.map(d=>({body:d.body,n:d.n.toArray(),type:d.type,amount:d.amount})),project:activeProject,planets:serializePlanetStores(),pad:{built:padState.built,body:padState.body,x:padState.x,z:padState.z},ship:{ingots:shipState.ingots,given:[...shipState.given],built:shipState.built},waterTool,waterLoad,lava:lavaPools.map(p=>({body:p.body,i:p.idx,state:p.state||'molten',timer:+(p.timer||0).toFixed(2)})),torchStock,torchSpent,cargoRun,cargoQueue,plans,standing,salvage:salvageSave(),pledges,cargoFreeRuns,refinery,fuelCells,torches:torches.filter(t=>t.left>0&&!t.tended).map(t=>({body:t.body,n:t.n.toArray(),left:+t.left.toFixed(1)})),stokers:stokers.map(st=>({body:st.body,n:st.n.toArray()})),ice:deposits.map(d=>d.iceShell?+d.ice.toFixed(3):null)}));$('save-state').textContent='Saved on this device'}catch{$('save-state').textContent='Saving unavailable in this browser'}}
function validateSave(d){
const vector=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite)&&Math.hypot(...a)>.5;
if(!Number.isFinite(d.at)||!Number.isInteger(d.drill)||d.drill<1||d.drill>DRILL_MAX||!Number.isInteger(d.moduleCount)||d.moduleCount<0||d.moduleCount>7||!Number.isInteger(d.activeRegion??0)||!regions[d.activeRegion??0]||d.moduleCount<regions[d.activeRegion??0].required||!vector(d.n)||!vector(d.back)||!Array.isArray(d.workers)||d.workers.length>18+d.moduleCount*6)throw Error('Invalid save');
for(let w of [...d.workers,...(d.job?[d.job]:[])]){if(!Number.isInteger(w.type))throw Error('Invalid worker');if(w===d.job){if(!Number.isFinite(w.remaining)||w.remaining<0||w.remaining>900)throw Error('Invalid job')}else if(!vector(w.n)||!Number.isInteger(w.index)||w.index<0||!Number.isFinite(w.accrued)||w.accrued<0||!Number.isFinite(w.wait)||w.wait<0)throw Error('Invalid worker state')}
if(!Array.isArray(d.visited)||!Array.isArray(d.discoveries)||!Array.isArray(d.caches))throw Error('Invalid journal');
}
for(const strip of [$('projects-panel'),$('bots')])
 strip.addEventListener('click',e=>{const t=e.target.closest('.panel-tab');if(t)setBuildTab(t.dataset.tab)});
for(let i=0;i<regions.length;i++)$('travel-'+i).onclick=()=>travelTo(i);
function loadGame(){try{let raw=localStorage.getItem(SAVE_KEY);if(!raw){toast('Walk to a pale aluminum outcrop and press Mine \u00b7 then carry it back to the ship');return}let d=JSON.parse(raw);if(d.version!==1||![d.store,d.cargo,d.levels].every(a=>Array.isArray(a)&&[7,10,16,names.length].includes(a.length)&&a.every(n=>Number.isFinite(n)&&n>=0)))throw Error('Invalid save');validateSave(d);activeRegion=d.activeRegion??0;for(let i=0;i<names.length;i++){store[i]=d.store[i]??0;cargo[i]=d.cargo[i]??0;levels[i]=Math.min(5,Math.floor(d.levels[i]??0))}drill=Math.max(1,Math.min(DRILL_MAX,d.drill||1));moduleCount=Math.max(0,Math.min(7,d.moduleCount||0));player.bit.material=mat(colors[drillMarks.indexOf(drill)],drill>1);for(let i=0;i<moduleCount;i++)applyModuleVisual(i);delivered=d.delivered||0;restorePlanetStores(d.planets);
 // Restore the smelter: what it holds, how far through it is, and the ingots banked.
 const sm=d.smelter||{};
 // A save from the single-charge smelter recorded aluminum in 'input'; that
 // charge was already paid for, so it carries over as one owed batch.
 smelterState.remaining=Number.isFinite(sm.remaining)?Math.max(0,Math.min(9999,Math.floor(sm.remaining)))
  :(Number.isFinite(sm.input)&&sm.input>0?1:0);
 smelterState.output=Math.max(0,Math.min(99999,Number.isFinite(sm.output)?Math.floor(sm.output):0));
 smelterState.progress=smelterState.remaining>0?Math.max(0,Math.min(SMELT.seconds,Number.isFinite(sm.progress)?sm.progress:0)):0;
 ingots=Math.max(0,Number.isFinite(d.ingots)?Math.floor(d.ingots):0);
 smelterState.built=!!sm.built&&!!d.researchDone;
 // A save made before any of this has no tally. Credit what Sprocket is
 // holding rather than starting a veteran player back at zero.
 aluminumLifetime=Number.isFinite(d.aluminumLifetime)?Math.max(0,d.aluminumLifetime):(store[0]||0)+(cargo[0]||0);
 researchDone=!!d.researchDone;
 researchEndsAt=researchDone?0:(Number.isFinite(d.researchEndsAt)?Math.max(0,d.researchEndsAt):0);
 if(researchEndsAt&&Date.now()>=researchEndsAt){researchDone=true;researchEndsAt=0}
 smelterHelpSeen=!!d.smelterHelpSeen;
 solarDone=!!d.solarDone;
 solarEndsAt=solarDone?0:(Number.isFinite(d.solarEndsAt)?Math.max(0,d.solarEndsAt):0);
 if(solarEndsAt&&Date.now()>=solarEndsAt){solarDone=true;solarEndsAt=0}
 const sp=d.solar||{};
 if(sp.built&&solarDone&&[sp.x,sp.z].every(Number.isFinite)&&Number.isFinite(sp.body)&&sp.body>=0&&sp.body<3){
  solarState.built=true;solarState.body=sp.body|0;solarState.x=sp.x;solarState.z=sp.z;
  solarPanel=buildPanelMesh(solarState.body,solarState.x,solarState.z);
  blockers.push({x:solarState.x,z:solarState.z,r:SOLAR.r,n:normalAt(solarState.x,solarState.z),region:solarState.body});
 }else{solarState.built=false}
 activeProject=PROJECTS.some(p=>p.id===d.project)?d.project:'';
 const pd=d.pad||{};
 // Restore the hull's contributions before the mesh is attached, so a part-built
 // ship comes back at the stage it was left at instead of popping in from empty.
 const sh=d.ship||{};
 shipState.ingots=THREE.MathUtils.clamp(Number(sh.ingots)||0,0,SHIP.ingots);
 shipState.given=SHIP.cost.map((need,i)=>{
  const v=Number(Array.isArray(sh.given)?sh.given[i]:0);
  return Number.isFinite(v)?THREE.MathUtils.clamp(v,0,need):0;
 });
 shipState.built=!!sh.built&&shipComplete();
 if(pd.built&&[pd.x,pd.z].every(Number.isFinite)&&Number.isFinite(pd.body)&&pd.body>=0&&pd.body<3){
  padState.built=true;padState.body=pd.body|0;padState.x=pd.x;padState.z=pd.z;
  dropCargoPadOn(padState.body);
  padMesh=buildPadMesh(padState.body,padState.x,padState.z);attachShipMesh();
  blockers.push({x:padState.x,z:padState.z,r:PAD.r,n:normalAt(padState.x,padState.z),region:padState.body});
 }else{padState.built=false}
 if(!padState.built){shipState.ingots=0;shipState.given=SHIP.cost.map(()=>0);shipState.built=false}
 if(smelterState.built)revealSmelter();else{smelterState.remaining=0;smelterState.output=0;smelterState.progress=0}restoreVesperLights(d.vesperLights);restoreMeteors(d.meteors);telemetry.init(d.telemetry,{drill,moduleCount,store:[...store],cargo:[...cargo],helpers:d.workers.length});
for(let i=0;i<deposits.length;i++){let field=d.fields?.[i];if(field&&Number.isFinite(field.remaining)&&Number.isFinite(field.readyAt)){deposits[i].remaining=THREE.MathUtils.clamp(field.remaining*(field.total?1:deposits[i].total/30),0,deposits[i].total);deposits[i].readyAt=Math.min(field.readyAt,Date.now()+REGEN_DELAY*1000);regenCatchUp(deposits[i]);}deposits[i].seen=!!d.seen?.[i];if(d.connected?.[i])connectField(deposits[i],true)}for(let r of d.visited??[]){r=REGION_RENAMES[r]??r;if(regions.some(x=>x.name===r))visited.add(r)};
initRobot(player,regions[activeRegion].spawn);if(Array.isArray(d.n)&&d.n.length===3&&d.n.every(Number.isFinite)){let n=new THREE.Vector3(...d.n).normalize();if(n.lengthSq()>.9&&canStand(n))initRobot(player,n)}if(!regionOpen(activeRegion)){let r=activeRegion;while(r>0&&!regionOpen(r))r--;activeRegion=r;initRobot(player,regions[r].spawn)}worlds[activeRegion].details.add(player.g);back.set(...(d.back??[0,0,1])).projectOnPlane(player.n).normalize();if(back.lengthSq()<.1)back.copy(player.forward);yaw=targetYaw=Number.isFinite(d.yaw)?d.yaw:.25;zoom=targetZoom=THREE.MathUtils.clamp(d.targetZoom||36,13,75);
let elapsed=Math.max(0,(Date.now()-d.at)/1000),cap=offlineCapSeconds(),offline=Math.min(cap,elapsed),earned=0;
for(let w of d.workers??[]){if(Number.isInteger(w.type)&&deposits[w.site]&&deposits[w.site].type!==w.type){ const was=deposits[w.site]; const free=x=>x.type===w.type&&!workers.some(y=>y.site===x); const moved=deposits.find(x=>free(x)&&x.region===was.region)||deposits.find(x=>free(x)&&moduleCount>=regions[x.region].required); if(moved)w.site=deposits.indexOf(moved);}if(!Number.isInteger(w.type)||w.type<0||w.type>=names.length||!deposits[w.site]||deposits[w.site].type!==w.type||drillMarks[w.type]>drill||moduleCount<regions[deposits[w.site].region].required||workers.filter(x=>x.type===w.type).length>=5)continue;pendingType=w.type;pendingRoute={site:deposits[w.site],path:botRoute(deposits[w.site])};if(!pendingRoute.path)continue;spawnBot();if(Array.isArray(w.n)){let n=new THREE.Vector3(...w.n).normalize();if(canStand(n,worker.site.region))initRobot(worker,n)}worker.index=Math.max(0,Math.min(worker.path.length-1,w.index||0));worker.phase=w.phase==='home'?'home':'out';worker.wet=w.wet?1:0;if(worker.wet)setBotCarry(worker,true);worker.wait=Math.max(0,w.wait||0);worker.accrued=Math.max(0,w.accrued||0);if(d.worldRevision!==9){initRobot(worker,workerHome(worker.site.region));worker.index=1;worker.phase='out';worker.wait=0;}}
for(const b of new Set(workers.map(w=>w.site?.region).filter(r=>r!==undefined)))freeTrappedWorkers(b);
offlineLevel=THREE.MathUtils.clamp(Math.floor(d.offlineLevel||0),0,OFFLINE_STEPS.length);motorLevel=THREE.MathUtils.clamp(Math.floor(d.motorLevel||0),0,MOTOR_STEPS.length);specialDrill=!!d.specialDrill;drillTipEndsAt=Number(d.drillTipEndsAt)||0;aetherTool=!!d.aetherTool;aetherToolEndsAt=Number(d.aetherToolEndsAt)||0;waterTool=!!d.waterTool;waterLoad=d.waterLoad>=1?1:0;waterFilling=0;restoreLavaPools(d.lava);
const readPledge=a=>Array.isArray(a)?names.map((_,i)=>Math.max(0,Number(a[i])||0)):emptyPledge();
pledges={};
for(const [k,v] of Object.entries(d.pledges||{}))if(Array.isArray(v))pledges[k]=readPledge(v);
// saves written before equipment used this path carried two named arrays
if(Array.isArray(d.drillPledge))pledges.drill=readPledge(d.drillPledge);
if(Array.isArray(d.modulePledge))pledges.module=readPledge(d.modulePledge);
refinery=!!d.refinery;fuelCells=Math.max(0,Number(d.fuelCells)||0);
cargoFreeRuns=Math.max(0,Math.floor(Number(d.cargoFreeRuns)||0));
torchStock=Math.max(0,Math.floor(Number(d.torchStock)||0));
// A run that finished while the game was closed still lands, rather than the
// load sitting in the air for ever or quietly vanishing.
cargoRun=null;
salvageLoad(d.salvage);
plans=(Array.isArray(d.plans)?d.plans:[]).filter(p=>typeof p==='string').slice(0,PLAN_MAX);
standing={};if(d.standing&&typeof d.standing==='object')for(const k in d.standing){const v=Number(d.standing[k]);if(/^\d+:\d+$/.test(k)&&v>0)standing[k]=Math.min(50000,v)}
cargoQueue=(Array.isArray(d.cargoQueue)?d.cargoQueue:[]).filter(q=>q&&regions[q.to]&&Number.isInteger(q.type)
 &&q.type>=0&&q.type<names.length&&Number.isFinite(q.amount)&&q.amount>=1).map(q=>({type:q.type,amount:q.amount,to:q.to,standing:!!q.standing}));
if(d.cargoRun&&regions[d.cargoRun.from]&&regions[d.cargoRun.to]
 &&Number.isInteger(d.cargoRun.type)&&d.cargoRun.type>=0&&d.cargoRun.type<names.length
 &&Number.isFinite(d.cargoRun.amount)&&d.cargoRun.amount>0&&d.cargoRun.amount<=CARGO.cap+1
 &&Number.isFinite(d.cargoRun.endsAt)){
 cargoRun={from:d.cargoRun.from,to:d.cargoRun.to,type:d.cargoRun.type,
  amount:d.cargoRun.amount,endsAt:Math.min(d.cargoRun.endsAt,Date.now()+CARGO.seconds*1000)};
 landCargo();
}
torchSpent=Math.max(0,Math.floor(Number(d.torchSpent)||0));
for(const t of torches)t.g?.removeFromParent();
torches=[];
for(const st of stokers)st.g?.removeFromParent();
stokers=[];
// All of this is optional: a save written before Veylorn existed carries none
// of it, and the defaults - every field iced over, no torches, no stock - are
// exactly right for a player who has never been there.
if(Array.isArray(d.ice))deposits.forEach((dep,i)=>{
 if(!dep.iceShell)return;
 const v=Number(d.ice[i]);
 dep.ice=Number.isFinite(v)?THREE.MathUtils.clamp(v,0,1):1;
 showIce(dep);
});
for(const st of (Array.isArray(d.stokers)?d.stokers:[]).slice(0,8)){
 const body=Math.floor(st.body);
 if(!isFrozenBody(body)||stokerOn(body)||!Array.isArray(st.n)||st.n.length!==3)continue;
 placeStokerAt(new THREE.Vector3(...st.n).normalize(),body);
}
// Nothing feeds a torch while the game is closed, so every seam a stoker was
// holding open has had the ice creep back over it by the time you return. This
// is what stops a closed tab from being a way to mine through solid ice for
// free - and it runs before the offline earnings below are worked out.
if(offline>0)for(const dep of deposits){
 if(!dep.iceShell||!isFrozenBody(dep.region))continue;
 const was=dep.ice;
 dep.ice=Math.min(1,dep.ice+offline/REFREEZE_SECONDS);
 if(dep.ice!==was)showIce(dep);
}
for(const t of (Array.isArray(d.torches)?d.torches:[]).slice(0,TORCH.max*4)){
 if(!isFrozenBody(t.body)||!Array.isArray(t.n)||t.n.length!==3)continue;
 const left=Number(t.left);
 if(!Number.isFinite(left)||left<=0||left>TORCH.burn)continue;
 if(torchesOn(t.body)>=TORCH.max)continue;
 if(placeTorchAt(new THREE.Vector3(...t.n).normalize(),t.body,left))torchStock++;
}
aetherFound=!!d.aetherFound||deposits.some(x=>x.type===AETHERITE&&x.seen);const savedF=Array.isArray(d.formations)?d.formations:(d.giant?[{body:0,...d.giant}]:[]);for(const o of savedF){const f=formations.find(x=>x.body===(o.body??0));if(!f)continue;f.broken=!!o.broken;f.hp=THREE.MathUtils.clamp(Math.floor(o.hp??GIANT_HITS),1,GIANT_HITS);f.readyAt=Number(o.readyAt)||0;f.stashClaimed=!!o.stashClaimed}for(const o of (d.drops||[])){if(!Array.isArray(o.n)||o.n.length!==3)continue;const pick={body:THREE.MathUtils.clamp(Math.floor(o.body||0),0,regions.length-1),n:new THREE.Vector3().fromArray(o.n).normalize(),type:THREE.MathUtils.clamp(Math.floor(o.type||0),0,names.length-1),amount:Math.max(0,Number(o.amount)||0)};if(pick.amount>.01){dropMesh(pick);drops.push(pick)}}
const awayGains=offlineEarningsByPlanet(offline);for(const [body,t,gain] of awayGains){localDeposit(body,t,gain);recordGain('robots_offline',names[t],gain);earned+=gain}
if(offline>=120&&awayGains.some(([,,g])=>g>=1))awayReport={seconds:offline,gains:awayGains};

if(d.job&&deposits[d.job.site]&&Number.isInteger(d.job.type)&&d.job.type>=0&&d.job.type<names.length){pendingType=d.job.type;assemblyBody=deposits[d.job.site].region;pendingRoute={site:deposits[d.job.site],path:botRoute(deposits[d.job.site])};buildTime=Math.max(0,d.job.remaining-elapsed);buildEndsAt=Date.now()+buildTime*1000;if(buildTime===0&&pendingRoute.path){spawnBot();telemetry.event('first helper completed',names[pendingType],true);let gain=rate(worker.type)*Math.min(cap,Math.max(0,elapsed-d.job.remaining))*.5;localDeposit(worker.site.region,worker.type,gain);recordGain('robots_offline',names[worker.type],gain);earned+=gain}}
for(let i=0;i<discoveries.length;i++){discoveries[i].read=Math.min(3,Math.max(0,d.discoveries?.[i]?.read||0));discoveries[i].logged=!!d.discoveries?.[i]?.logged;discoveries[i].parts.forEach((p,k)=>p.visible=k<discoveries[i].read)}caches.forEach((c,i)=>c.taken=!!d.caches?.[i]);toast(earned>=1?'Welcome back · helpers gathered '+fmt(earned)+' materials':'Kestrel restored · welcome back');if(awayReport)setTimeout(()=>openSheet('away'),900);saveGame()}catch{saveBlocked=true;$('save-state').textContent='Saved progress unreadable · original save preserved';toast('Saved progress could not be loaded');}}
addEventListener('pagehide',()=>{telemetry.end('page hidden or closed');saveGame()});document.addEventListener('visibilitychange',()=>{if(document.hidden){telemetry.end('tab hidden');saveGame()}else{last=performance.now();telemetry.begin()}});

let scout,starfield=null;
// ---------------------------------------------------------------------------
// CINDER - building the three worlds.
//
// Each planet gets its own baked geometry, its own scenery parented straight
// into worlds[body].details, and its own deposits appended to the shared list.
// Appending matters: saves index fields, seen flags and helper assignments by
// deposit index, so new fields may only ever go on the end.
//
// Everything here draws from cRand(), never rand(), so bodies 0-5 are bit-for-bit
// what they were before Cinder existed.
// ---------------------------------------------------------------------------
const CINDER_SCORCH=new THREE.Color('#2b2023');   // burnt rock ringing the lava
const CINDER_PALETTE=[
 // PYRRHA - warm rust and burnt orange over dark charcoal rock, molten accents.
 {low:'#a8512f',high:'#e08a4c',rock:'#3d343f',magma:'#ff9a44',accent:'#ffc06a',span:3.0,magmaBelow:.26,magmaMix:.85},
 // THERAXIS - dark volcanic stone lit by teal and amber geothermal colour.
 // Charcoal and dark volcanic brown low down, warm reddish cooled lava up on
 // the terraces, molten amber in the hollows. No teal anywhere - the springs
 // are the only turquoise on this planet, which is what makes them read.
 // charcoal low -> warm cooled lava through the middle -> slate on the tops,
 // amber only in the hollows. Turquoise appears nowhere but the springs.
 {low:'#453239',mid:'#9a5c38',high:'#6b606a',rock:'#2a2329',magma:'#ffab45',accent:'#d8763a',
  span:3.3,magmaBelow:.05,magmaMix:.45,slopeDark:.2},
 // IGNARA - crimson and deep purple, cut through with bright magma.
 {low:'#72204a',high:'#cc4156',rock:'#311431',magma:'#ff6f3a',accent:'#d47ce2',span:3.8,magmaBelow:.12,magmaMix:.92,smooth:true},
 // NIVARA - the gentlest: soft icy blue over white, lavender in the shadows.
 {low:'#bcd8ee',mid:'#e8f2fb',high:'#ffffff',rock:'#6f6d94',magma:'#cdbdf0',accent:'#bfa8e8',span:2.6,magmaBelow:0,magmaMix:0,slopeDark:.26,smooth:true},
 // ISKARA - richer blue ice and cool steel grey, with teal in the hollows.
 {low:'#73b4d6',mid:'#a8bcc8',high:'#ffffff',rock:'#44566a',magma:'#6fd6cf',accent:'#49c7c0',span:2.8,magmaBelow:0,magmaMix:0,slopeDark:.32,smooth:true},
 // CRYALIS - deep ice blue through cold violet to brilliant white.
 {low:'#4f9fdd',mid:'#9b86e4',high:'#ffffff',rock:'#36477a',magma:'#5ce3da',accent:'#58e0d8',span:3.0,magmaBelow:0,magmaMix:0,slopeDark:.30,smooth:true}
];
// One sheet of melt at a single level: flat across the basins, climbing to meet
// the rock exactly at the shoreline. Only the submerged triangles are kept, so
// the ridges stay bare.
let ignaraSea=null;
// Where the lava runs narrow, with shores facing each other across it - a real
// isthmus rather than open sea. Those are the places a crossing belongs, which
// is why they are found from the terrain itself instead of being laid out in a
// pattern: a regular network of causeways would look exactly as contrived as
// the ridges did.
function planIgnaraBridges(count){
 const spec=CINDER_TERRAIN[2],level=ignaraSeaLevel();
 const wet=q=>cinderSurface(q,IGNARA_BODY)<level;
 const REACH=8,STEP=.9;
 const found=[];
 for(let t=0;t<2600&&found.length<count*5;t++){
  const mid=cinderSpot(11);
  if(!wet(mid))continue;
  // Walk outward along four opposing pairs of tangents; a crossing needs dry
  // ground on BOTH sides and not too far off.
  let best=null;
  for(let k=0;k<4;k++){
   const ang=k*Math.PI/4;
   const ends=[];
   for(const sign of [1,-1]){
    let hit=null;
    for(let r=STEP;r<=REACH;r+=STEP){
     const q=offsetNormal(mid,Math.cos(ang)*r*sign,Math.sin(ang)*r*sign);
     if(!wet(q)){hit={q,r};break}
    }
    if(!hit)break;
    ends.push(hit);
   }
   if(ends.length!==2)continue;
   const width=ends[0].r+ends[1].r;
   if(!best||width<best.width)best={width,a:ends[0].q,b:ends[1].q};
  }
  if(!best||best.width>REACH*1.6||best.width<2.6)continue;
  found.push({mid,...best});
 }
 if(!found.length)return;
 // Spread them around the world rather than clustering on one channel.
 const chosen=farthestFirst(found.map(f=>f.mid),count);
 spec.bridges=chosen.map(m=>{
  const f=found.find(x=>x.mid===m);
  // Raised just clear of the melt along its whole length, so it is a causeway
  // and not a ramp that dips under.
  let deepest=0;
  for(let s=0;s<=10;s++){
   const q=f.a.clone().lerp(f.b,s/10).normalize();
   deepest=Math.max(deepest,level-cinderSurface(q,IGNARA_BODY));
  }
  return {a:f.a.clone(),b:f.b.clone(),w:1.9,rise:Math.max(.4,deepest+.85)};
 });
}
function buildIgnaraSea(body){
 const level=ignaraSeaLevel();
 const src=new THREE.IcosahedronGeometry(1,30),sp=src.attributes.position;
 const verts=[],cols=[];
 const deep=new THREE.Color(LAVA_DEEP),hot=new THREE.Color(LAVA_HOT),core=new THREE.Color(LAVA_CORE);
 const n=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()];
 for(let i=0;i<sp.count;i+=3){
  const h=[0,0,0];let wet=0;
  for(let j=0;j<3;j++){
   n[j].fromBufferAttribute(sp,i+j).normalize();
   h[j]=cinderSurface(n[j],body);
   if(h[j]<level)wet++;
  }
  if(!wet)continue;                       // wholly dry land
  for(let j=0;j<3;j++){
   const r=Math.max(level,h[j]);          // meets the rock at the shore
   verts.push(n[j].x*r,n[j].y*r,n[j].z*r);
   // Deepest melt burns brightest; the shallows cool towards dark crust.
   const t=THREE.MathUtils.clamp((level-h[j])/1.6,0,1);
   const c=t>.5?hot.clone().lerp(core,(t-.5)*2):deep.clone().lerp(hot,t*2);
   cols.push(c.r,c.g,c.b);
  }
 }
 src.dispose();
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
 geo.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));
 geo.computeVertexNormals();
 ignaraSea=new THREE.Mesh(geo,lavaMaterial());
 worlds[body].root.add(ignaraSea);
 return ignaraSea;
}
// THERMAL TORCHES and FROZEN FIELDS.
//
// A Veylorn field carries two entirely separate numbers: `remaining`, the ore
// still in it, and `ice`, how encased it is. Heat only ever moves `ice`. That
// separation is the whole point - a field can freeze solid half-mined and will
// still hold exactly the ore it had when you walked away.
const TORCH={ingots:14,cost:[0,260,180,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
 burn:75,warn:18,r:5.2,max:3,batch:3,
 fuel:12,fuelAmount:120};   // ember index, and what one recharge costs
const THAW_SECONDS=12,REFREEZE_SECONDS=45,MINEABLE_ICE=.15;
let torches=[],torchStock=0,torchSpent=0;   // charged in the rack, and burnt out awaiting fuel
// Blocked the same way an unworkable Aetherite seam is, so every path that
// already asks "may this be mined?" picks it up for free.
const iceBlocked=d=>!!d&&d.ice>MINEABLE_ICE;
const torchesOn=body=>torches.filter(t=>t.body===body&&t.left>0).length;
// A stoker's torches do not use up the three you may carry and place yourself.
const handTorchesOn=body=>torches.filter(t=>t.body===body&&t.left>0&&!t.tended).length;
function torchAfford(){return canPayGlobal(TORCH.cost)&&ingots>=TORCH.ingots}
function buyTorches(){
 if(!nearBase()||!torchAfford())return;
 payGlobal(TORCH.cost,'Thermal Torches');
 commitGoodPurchase(planGoodPurchase(activeRegion,'ingots',TORCH.ingots));
 torchStock+=TORCH.batch;
 burst(ground(player.n,1.1),'#ffb15e',16);sound(640,.35);
 toast(TORCH.batch+' thermal torches built \u00b7 they are yours to keep and refuel');
 saveGame();updateUI();
}
// Recharging happens at a pad, by itself, the way the water carrier fills at a
// spring: if a torch is empty and there is ember to burn, it is seen to. Ember
// is mined on the volcanic worlds, so keeping Veylorn lit means carrying fire
// out from Cinder - the previous chapter's output feeding the next one's cost.
const torchFuelReady=()=>spendableRaw(activeRegion,TORCH.fuel,true)>=TORCH.fuelAmount;
let refuelClock=0;
function tickTorchRefuel(dt){
 // Only three can burn at a time, so there is no sense charging more than a
 // couple of spares - and doing so ate entire ember shipments as they landed.
 if(torchSpent<=0||torchStock>=TORCH.max*2||!nearBase()||flight){refuelClock=0;return}
 refuelClock+=dt;
 if(refuelClock<1.1)return;
 refuelClock=0;
 if(!torchFuelReady()){
  if(!torchFuelWarned){torchFuelWarned=true;
   toast('Torches need '+fmt(TORCH.fuelAmount)+' ember each to recharge')}
  return;
 }
 const got=drawRaw(activeRegion,TORCH.fuel,TORCH.fuelAmount);
 if(got.total<TORCH.fuelAmount-1e-6)return;
 torchSpent--;torchStock++;torchFuelWarned=false;
 burst(ground(player.n,.9),'#ffb15e',10);sound(560,.25);
 toast('Torch recharged \u00b7 '+torchStock+' ready'+(torchSpent?' \u00b7 '+torchSpent+' still empty':''));
 saveGame();updateUI();
}
let torchFuelWarned=false;
// Why a torch cannot go down here, in the player's words - the button shows it.
function torchRefusal(){
 if(!isFrozenBody(activeRegion))return 'Only needed on the frozen worlds';
 if(torchStock<=0)return torchSpent>0?'All torches are empty \u00b7 recharge at the pad'
  :'No torches \u00b7 build them in the Workshop';
 if(handTorchesOn(activeRegion)>=TORCH.max)return 'Three torches already burning here';
 if(!terrainWalkable(player.n,activeRegion))return 'Needs solid ground';
 if(!canStand(player.n,activeRegion))return 'Step clear of the seam, then place it';
 return '';
}
function placeTorch(){
 if(torchRefusal())return;
 const t=placeTorchAt(player.n.clone(),activeRegion,TORCH.burn);
 if(!t)return;
 burst(ground(t.n,.6,t.body),'#ffd79a',12);sound(430,.3);
 toast('Thermal torch lit · '+Math.round(TORCH.burn)+'s of heat');
 saveGame();updateUI();
 return t;
}
// Building one is separate from deciding to: a reload rebuilds torches that
// were already burning, and must not charge the rack a second time.
function placeTorchAt(n,body,left,tended){
 const g=new THREE.Group();
 g.position.copy(ground(n,0,body));
 g.quaternion.setFromUnitVectors(UP,n);
 worlds[body].details.add(g);
 // A small, friendly heater: a dark housing, a glowing core, and a ring of
 // warmth on the snow. Deliberately not a bonfire.
 cyl(.42,.5,.26,'#3b3a46',g,0,.13,0,8);
 const core=mesh(new THREE.IcosahedronGeometry(.3,0),'#ffb15e',g);
 core.position.y=.44;core.material=mat('#ffb15e',true);
 for(let i=0;i<4;i++){const leg=mesh(new THREE.BoxGeometry(.07,.42,.07),'#3b3a46',g);
  const a2=i*Math.PI/2+.4;leg.position.set(Math.cos(a2)*.34,.21,Math.sin(a2)*.34)}
 const halo=mesh(new THREE.RingGeometry(TORCH.r*.35,TORCH.r,28),'#ffb15e',g);
 halo.rotation.x=-Math.PI/2;halo.position.y=.05;
 halo.material=new THREE.MeshBasicMaterial({color:'#ffb15e',transparent:true,
  opacity:.17,side:THREE.DoubleSide,depthWrite:false});
 const t={body,n,g,core,halo,left,tended:!!tended,warned:left<=TORCH.warn};
 torches.push(t);torchStock--;
 return t;
}
// Is this spot inside the warmth of a torch that is still burning?
function heatAt(n,body){
 let best=0;
 for(const t of torches){
  if(t.body!==body||t.left<=0)continue;
  const d=distance(n,t.n);
  if(d<TORCH.r)best=Math.max(best,1-d/TORCH.r);
 }
 return best;
}
function tickTorches(dt){
 for(let i=torches.length-1;i>=0;i--){
  const t=torches[i];
  t.left-=dt;
  if(t.left<=0){
   t.g.removeFromParent();t.g.traverse(o=>o.geometry?.dispose());
   torches.splice(i,1);
   if(t.tended)continue;            // its stoker will light another; nothing to recharge
   torchSpent++;torchFuelWarned=false;
   if(t.body===activeRegion){toast('A thermal torch has burned out \u00b7 recharge it at the pad');sound(200,.3)}
   saveGame();continue;
  }
  if(!t.warned&&t.left<=TORCH.warn){
   t.warned=true;
   if(t.body===activeRegion){toast('Torch burning low · '+Math.round(t.left)+'s left');sound(300,.25)}
  }
  if(t.body!==activeRegion)continue;
  // Burns steadily, then flickers once it is nearly spent.
  const low=t.left<=TORCH.warn,pulse=low?.55+.45*Math.sin(time*9):.85+.15*Math.sin(time*2.4);
  t.core.material.emissiveIntensity=1.25*pulse;
  t.halo.material.opacity=(low?.1:.17)*pulse;
  t.core.scale.setScalar(.9+.14*Math.sin(time*3.1));
  if(Math.random()<dt*5)burst(ground(t.n,.55,t.body),'#ffd79a',1);
 }
}
// THERMAL SUPPORT HELPER.
//
// A torch burns for seventy-five seconds, which is fine while you are standing
// there and useless the moment you walk away: a mining helper on a Veylorn world
// only earns while a seam is thawed, so without one of these it stops working
// the instant the last torch dies. The stoker is the answer to that. It is not
// a miner. It carries torches out to the seams its crew is working and keeps
// them lit, paying for the heat in ember drawn from that planet's own store -
// which is what the cargo freighters are for.
//
// One per frozen world, and it only ever burns what is stored on its own world,
// so running three of them means keeping three worlds supplied.
const STOKER={ingots:18,
 cost:[0,0,0,0,0,0,0,0,0,0,0,0,900,260,180,0,0],   // ember, voidglass, rime
 torches:2,          // how many seams it keeps open at once
 emberPerMin:40,     // upkeep, drawn from the planet it stands on
 fuel:12};           // ember
let stokers=[];
const stokerOn=body=>stokers.find(s=>s.body===body)||null;
const stokerAfford=()=>canPayGlobal(STOKER.cost)&&ingots>=STOKER.ingots;
function stokerRefusal(){
 if(!nearBase())return 'Return to the pad';
 if(isFrozenBody(activeRegion)&&stokerOn(activeRegion))return 'This world already has one';
 const ready=pledgeDone('stoker',STOKER.cost);
 if(!ready)return pledgeCanAdd('stoker',STOKER.cost)?'':pledgeWhere('stoker',STOKER.cost);
 if(!isFrozenBody(activeRegion))
  return 'Stocked \u00b7 assemble it at a landing pad on Veylorn';
 if(stokerOn(activeRegion))return 'This world already has one';
 if(ingots<STOKER.ingots)return 'Needs '+STOKER.ingots+' aluminum ingots';
 return '';
}
function buyStoker(){
 if(!nearBase()||flight)return;
 if(!pledgeDone('stoker',STOKER.cost)){
  const moved=addToPledge('stoker',STOKER.cost,'Thermal Support Helper');
  if(!pledgeDone('stoker',STOKER.cost)){
   toast(moved>1e-8?'Delivered '+fmt(moved)+' \u00b7 still needs '+pledgeNote('stoker',STOKER.cost)
    :pledgeWhere('stoker',STOKER.cost));
   sound(moved>1e-8?520:220,.2);saveGame();updateUI();return;
  }
 }
 // Stocked. It is assembled on the world whose crew it will keep working.
 if(!isFrozenBody(activeRegion)){
  toast('Stocked \u00b7 assemble it at a landing pad on Veylorn');sound(520,.2);saveGame();updateUI();return;
 }
 if(stokerOn(activeRegion)){toast('This world already has one');return}
 if(ingots<STOKER.ingots){
  toast('Needs '+fmt(STOKER.ingots-ingots)+' more aluminum ingots \u00b7 smelt them on Ferrix');
  sound(220,.2);updateUI();return;
 }
 setPledge('stoker',emptyPledge());
 commitGoodPurchase(planGoodPurchase(activeRegion,'ingots',STOKER.ingots));
 placeStokerAt(offsetNormal(localBase(),2.6,1.1),activeRegion);
 toast('Thermal support helper assembled · it feeds on ember stored here');
 sound(560,.34);saveGame();updateUI();
}
function placeStokerAt(n,body){
 const g=new THREE.Group();
 g.position.copy(ground(n,0,body));
 g.quaternion.setFromUnitVectors(UP,n);
 worlds[body].details.add(g);
 // A squat, patient machine: a heated drum on treads with a rack of spare
 // torches on its back. It reads as a worker, not as a second robot.
 cyl(.62,.72,.46,'#41414f',g,0,.23,0,8);
 const drum=mesh(new THREE.CylinderGeometry(.34,.34,.52,10),'#ff9f4a',g);
 drum.position.y=.72;drum.material=mat('#ff9f4a',true);
 for(let i=0;i<3;i++){const rod=mesh(new THREE.BoxGeometry(.09,.5,.09),'#2f2f3a',g);
  rod.position.set(-.42+i*.18,.78,-.3)}
 for(let i=0;i<2;i++){const tread=mesh(new THREE.BoxGeometry(.3,.22,1.1),'#2b2b35',g);
  tread.position.set(i?.52:-.52,.11,0)}
 const st={body,n:n.clone(),g,drum,owed:0,dry:false};
 stokers.push(st);
 return st;
}
// Which seam is worth heating next: one its own crew is working, with ore left
// in it, that no torch is already covering.
function stokerTarget(st){
 let best=null,bestScore=-1;
 const crew=workers.filter(w=>w.site&&w.site.region===st.body);
 for(const d of deposits){
  if(d.region!==st.body||!d.iceShell||d.remaining<=0)continue;
  if(heatAt(d.n,d.region)>0)continue;                 // already warm
  const worked=crew.some(w=>w.type===d.type)?2:0;
  const score=worked+d.remaining/Math.max(1,d.total);
  if(score>bestScore){bestScore=score;best=d}
 }
 return best;
}
function tickStokers(dt){
 for(const st of stokers){
  // Upkeep first. It buys heat from the world it is standing on, never from
  // anywhere else - that is the whole reason to ship ember out here.
  st.owed+=dt*STOKER.emberPerMin/60;
  if(st.owed>=1){
   const want=Math.floor(st.owed);
   const got=drawRaw(st.body,STOKER.fuel,want,{allowLegacy:false});
   st.owed-=got.total;
   recordBurn('Thermal helper upkeep',STOKER.fuel,got.total);
   const dry=got.total<want-1e-6;
   if(dry!==st.dry&&st.body===activeRegion)
    toast(dry?'Thermal helper is out of ember · ship some here'
             :'Thermal helper is burning again');
   st.dry=dry;
   if(dry)st.owed=0;
  }
  if(st.drum)st.drum.material.emissiveIntensity=st.dry?.12:.9+.3*Math.sin(time*2.6);
  if(st.dry)continue;
  let guard=STOKER.torches;
  while(torches.filter(t=>t.body===st.body&&t.left>0&&t.tended).length<STOKER.torches&&guard-->0){
   const d=stokerTarget(st);
   if(!d)break;
   if(!placeTorchAt(d.n.clone(),st.body,TORCH.burn,true))break;
  }
 }
}
// Ice retreats under heat and creeps back without it. Refreezing is deliberately
// slower than thawing, so stepping away for a moment does not undo the work.
function tickIce(dt){
 // The world under your feet, plus any world a stoker is working - that is how
 // a Veylorn crew keeps earning after you have flown home.
 const live=new Set();
 if(isFrozenBody(activeRegion))live.add(activeRegion);
 for(const st of stokers)if(!st.dry)live.add(st.body);
 if(!live.size)return;
 for(const d of deposits){
  if(!d.iceShell||!live.has(d.region))continue;
  const here=d.region===activeRegion;
  const warm=heatAt(d.n,d.region);
  const was=d.ice;
  if(warm>0)d.ice=Math.max(0,d.ice-dt*(.4+warm)/THAW_SECONDS*2);
  else d.ice=Math.min(1,d.ice+dt/REFREEZE_SECONDS);
  if(d.ice!==was&&here)showIce(d);
  if(warm>0&&d.ice>0&&here&&Math.random()<dt*2.2)burst(ground(d.n,.7,d.region),'#dff2ff',1);
  // Mining stops the moment the ice closes back over the seam.
  if(d===target&&iceBlocked(d)&&mining){mining=false;mineProgress=0}
 }
}
function showIce(d){
 if(!d.iceShell)return;
 const v=d.ice;
 d.iceShell.visible=v>.02;
 d.iceShell.scale.setScalar(.35+.65*v);
 for(const m of d.iceShell.children)m.material.opacity=.2+.62*v;
}
// VEYLORN WIND. These worlds are always blowing. One axis in world space carries
// the weather, and what you feel locally is that axis flattened onto the ground
// under you - so the wind is one coherent direction across the whole planet
// rather than something that changes as you turn around. The axis turns slowly,
// the strength breathes, and gusts ride on top; it never falls to nothing.
const WIND=[
 // base, gust, how fast the direction turns, snow count, and the lull: how
 // often the wind drops away and for how long when it does.
 {base:1.2,gust:0.8,turn:.045,puffs:34,lullEvery:40,lullFor:13},  // NIVARA  - long breaks
 {base:2.0,gust:1.3,turn:.038,puffs:52,lullEvery:46,lullFor:8},   // ISKARA  - shorter
 {base:2.6,gust:2.0,turn:.030,puffs:70,lullEvery:52,lullFor:4.5}];// CRYALIS - moments only
const windAxis=new THREE.Vector3(1,0,0);
let windAngle=1.1,windGust=0;
const windFor=body=>WIND[body-VEYLORN_FIRST]||null;
// Peak wind stays under Sprocket's walking speed, so you can always make
// headway upwind - pushed around, never shoved helplessly across the planet.
// 1 in full weather, easing down to 0 through the middle of a lull, so the
// wind dies away and returns rather than being switched off and on.
function windLull(w){
 if(!w.lullFor)return 1;
 const t=time%w.lullEvery;
 if(t>w.lullFor)return 1;
 const ramp=Math.min(2.2,w.lullFor*.35);
 if(t<ramp)return 1-THREE.MathUtils.smoothstep(t,0,ramp);
 if(t>w.lullFor-ramp)return THREE.MathUtils.smoothstep(t,w.lullFor-ramp,w.lullFor);
 return 0;
}
function windSpeed(body){
 const w=windFor(body);
 return w?(w.base+w.gust*windGust)*windLull(w):0;
}
const windCalm=body=>{const w=windFor(body);return w?windLull(w)<.12:false};
function tickWind(dt,body){
 const w=windFor(body);
 if(!w)return;
 windAngle+=dt*w.turn;
 windAxis.set(Math.cos(windAngle),Math.sin(windAngle*.63)*.45,Math.sin(windAngle)).normalize();
 // Gusts: a slow swell with a faster ripple over it, squared so the lulls are
 // long and the hard pushes are brief.
 const swell=.5+.5*Math.sin(time*.23+Math.sin(time*.071)*1.4);
 windGust=swell*swell*(.72+.28*Math.max(0,Math.sin(time*.9)));
}
// Drifting snow. One reusable pool of specks that stream downwind and wrap round
// when they get too far, so the count stays fixed however long you play. This is
// the main way the wind is READ: you can see which way the weather is going
// without looking at any UI.
let snowPool=null,snowBody=-1;
function buildSnow(body){
 if(snowPool){snowPool.g.removeFromParent();snowPool.g.traverse(o=>o.geometry?.dispose())}
 const w=windFor(body);
 if(!w){snowPool=null;snowBody=body;return}
 const g=new THREE.Group();worlds[body].details.add(g);
 const flakes=[];
 const geo=new THREE.PlaneGeometry(.34,.1);
 for(let i=0;i<w.puffs;i++){
  const m=new THREE.Mesh(geo,mat(i%3?'#ffffff':'#dceaf5'));
  m.material.transparent=true;m.material.opacity=.7;
  g.add(m);
  flakes.push({m,n:null,life:Math.random()*2.4,h:.35+Math.random()*2.3,spin:Math.random()*6});
 }
 snowPool={g,flakes,geo};snowBody=body;
}
function tickSnow(dt){
 if(snowBody!==activeRegion)buildSnow(activeRegion);
 if(!snowPool)return;
 const body=activeRegion,speed=windSpeed(body);
 for(const f of snowPool.flakes){
  f.life-=dt;
  // Recycled upwind of Sprocket, so the snow is always streaming past her.
  if(f.life<=0||!f.n){
   const back=windPush(player.n,body);
   const a=Math.random()*6.283,r=3+Math.random()*13;
   let seed=offsetNormal(player.n,Math.cos(a)*r,Math.sin(a)*r);
   if(back)seed=offsetNormal(seed,-back.x*2,-back.z*2);
   f.n=seed.normalize();f.life=1.6+Math.random()*2.2;
   f.h=.3+Math.random()*2.4;
  }
  const dir=windPush(f.n,body);
  if(dir)f.n=stepNormal(f.n,dir,speed*dt*1.35);
  f.m.position.copy(ground(f.n,f.h,body));
  f.m.quaternion.copy(camera.quaternion);
  // Lie the streak along the wind as it appears on screen.
  if(dir){const v=dir.clone().normalize().applyQuaternion(camera.quaternion.clone().invert());
   f.m.rotateZ(Math.atan2(v.y,v.x));}
  f.spin+=dt*2;
  const fade=Math.min(1,f.life*1.1);
  f.m.material.opacity=.1+.34*fade;
  f.m.scale.setScalar(.85+.15*Math.sin(f.spin));
 }
}
// The landing is in the lee of the base: no wind on the pad itself, easing in
// as Sprocket walks out of it.
const windShelter=n=>THREE.MathUtils.smoothstep(distance(n,localBase()),4.7,10.5);
// The wind where Sprocket is standing: the weather axis laid flat on the ground.
function windPush(n,body){
 const w=windFor(body);
 if(!w)return null;
 const t=windAxis.clone().projectOnPlane(n);
 if(t.lengthSq()<1e-8)return null;      // standing on the wind's own pole
 const shelter=body===activeRegion?windShelter(n):1;
 if(shelter<=0)return null;
 return t.normalize().multiplyScalar(windSpeed(body)*shelter);
}
function tickIgnaraSea(dt){
 if(!ignaraSea||activeRegion!==IGNARA_BODY)return;
 const m=ignaraSea.material;
 m.emissiveIntensity=.78+.17*Math.sin(time*.9)+.06*Math.sin(time*2.3);
 // A slow crawl, a fraction of a degree, so the crust drifts over the rock.
 ignaraSea.rotation.y=Math.sin(time*.07)*.004;
 ignaraSea.rotation.x=Math.cos(time*.05)*.003;
}
function buildCinderLand(body){
 const k=body-CINDER_FIRST,pal=CINDER_PALETTE[k];
 const geo=new THREE.IcosahedronGeometry(1,30),pos=geo.attributes.position,cols=[];
 const cLow=new THREE.Color(pal.low),cHigh=new THREE.Color(pal.high),
       cRock=new THREE.Color(pal.rock),cMagma=new THREE.Color(pal.magma),
       cMid=pal.mid?new THREE.Color(pal.mid):null;
 const spec=CINDER_TERRAIN[k];
 const scorch=[...(spec.pools||[]),...(spec.vents||[])]
  .map(b=>({n:b.n,r:b.r,lo:b.r*.85,hi:b.r*1.9,cos:Math.cos(b.r*1.9/R)}));
 const smooth=!!pal.smooth;
 const center=new THREE.Vector3();
 const vh=[0,0,0],vn=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()];
 for(let i=0;i<pos.count;i+=3){
  let lo=Infinity,hi=-Infinity,sum=0;
  center.set(0,0,0);
  for(let j=0;j<3;j++){
   const n=vn[j].fromBufferAttribute(pos,i+j).normalize();
   const h=cinderSurface(n,body);
   vh[j]=h;
   lo=Math.min(lo,h);hi=Math.max(hi,h);sum+=h;center.add(n);
   pos.setXYZ(i+j,n.x*h,n.y*h,n.z*h);
  }
  center.normalize();
  // Height drives the rock colour; the steepest faces darken toward bare rock;
  // the deepest ground glows, which is what reads as magma in the fissures.
  const rel=THREE.MathUtils.clamp((sum/3-R+pal.span*.45)/pal.span,0,1);
  const slope=THREE.MathUtils.clamp((hi-lo)*.9,0,1);
  const c=cMid
   ?(rel<.5?cLow.clone().lerp(cMid,rel*2):cMid.clone().lerp(cHigh,(rel-.5)*2))
   :cLow.clone().lerp(cHigh,rel);
  if(rel<pal.magmaBelow)c.lerp(cMagma,(1-rel/pal.magmaBelow)*pal.magmaMix);
  c.lerp(cRock,slope*(pal.slopeDark??.34));
  if(scorch.length){
   let burn=0;
   for(const b of scorch){
    if(center.dot(b.n)<b.cos)continue;          // cheap reject before any acos
    const d=distance(center,b.n);
    burn=Math.max(burn,1-THREE.MathUtils.smoothstep(d,b.lo,b.hi));}
   if(burn>0)c.lerp(CINDER_SCORCH,burn*.88);
  }
  if(!smooth)c.multiplyScalar(.9+cRand()*.14);
  if(!smooth){for(let j=0;j<3;j++)cols.push(c.r,c.g,c.b)}
  else{
   // Re-tint each corner for its own height, keeping this face's slope and
   // scorch, so the ramp runs continuously across the whole world.
   const shade=(rel0,base)=>{
    const q=cMid
     ?(rel0<.5?cLow.clone().lerp(cMid,rel0*2):cMid.clone().lerp(cHigh,(rel0-.5)*2))
     :cLow.clone().lerp(cHigh,rel0);
    if(rel0<pal.magmaBelow)q.lerp(cMagma,(1-rel0/pal.magmaBelow)*pal.magmaMix);
    q.lerp(cRock,slope*(pal.slopeDark??.34));
    if(base)q.lerp(CINDER_SCORCH,base);
    return q;
   };
   let burn2=0;
   if(scorch.length)for(const b of scorch){
    if(center.dot(b.n)<b.cos)continue;
    burn2=Math.max(burn2,1-THREE.MathUtils.smoothstep(distance(center,b.n),b.lo,b.hi));
   }
   for(let j=0;j<3;j++){
    const rv=THREE.MathUtils.clamp((vh[j]-R+pal.span*.45)/pal.span,0,1);
    const q=shade(rv,burn2*.88);
    cols.push(q.r,q.g,q.b);
   }
  }
 }
 geo.setAttribute('color',new THREE.Float32BufferAttribute(cols,3));
 geo.computeVertexNormals();
 const m=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,flatShading:!pal.smooth,roughness:1}));
 m.receiveShadow=true;worlds[body].root.add(m);return m;
}

// A prop standing on the surface of one Cinder world.
function cinderProp(body,n,build,blockR=0){
 const g=new THREE.Group();
 g.position.copy(ground(n,0,body));
 g.quaternion.setFromUnitVectors(UP,n);
 worlds[body].details.add(g);
 build(g);
 if(blockR>0)blockers.push({n:n.clone(),r:blockR,region:body});
 return g;
}
// Is there room here, clear of everything already placed on this world?
function cinderClear(body,n,gap,level=0,spread=0){
 if(distance(n,CINDER_LANDING)<6.5)return false;
 if(blockers.some(b=>b.n&&!(b.pad&&!shippingReady())&&(b.field?b.field.region===body:b.region===body)&&distance(n,b.n)<gap+(b.r||0)))return false;
 if(spread>0&&deposits.some(d=>d.region===body&&distance(n,d.n)<spread))return false;
 if(body===IGNARA_BODY){
  if(!ignaraDry(n,IGNARA_SHORE))return false;
  for(let i=0;i<12;i++)
   if(!ignaraDry(offsetNormal(n,Math.cos(i*Math.PI/6)*2.1,Math.sin(i*Math.PI/6)*2.1),.15))return false;
 }
 if(level>0){const h0=surfaceFor(n,body);
  for(let i=0;i<12;i++){const q=offsetNormal(n,Math.cos(i*Math.PI/6)*2.1,Math.sin(i*Math.PI/6)*2.1);
   if(Math.abs(surfaceFor(q,body)-h0)>level)return false;}}
 return true;
}
function cinderFindSpot(body,gap,away=7,level=0,spread=0){
 for(let i=0;i<400;i++){const n=cinderSpot(away);if(cinderClear(body,n,gap,level,spread))return n}
 return null;
}
// Even coverage has to be built in, not hoped for. Scattering ten points over a
// sphere at random clumps them every time - that is simply how uniform sampling
// behaves at small counts - and a fixed lattice fares no better, because its
// cells land wherever they land, including on ground no field can sit on. So
// gather every spot that passes the terrain test, then take them farthest-first:
// each new position is the candidate furthest from everything chosen so far.
// The result is as evenly spread as the world's own terrain permits.
function cinderCandidates(body,gap,away,level,want=900){
 const out=[];
 for(let i=0;i<4000&&out.length<want;i++){
  const n=cinderSpot(away);
  if(cinderClear(body,n,gap,level))out.push(n);
 }
 return out;
}
// How much the ground rises and falls across a field's footprint.
function cinderRough(body,n){
 const h0=surfaceFor(n,body);let m=0;
 for(let i=0;i<12;i++){
  const q=offsetNormal(n,Math.cos(i*Math.PI/6)*2.1,Math.sin(i*Math.PI/6)*2.1);
  const v=Math.abs(surfaceFor(q,body)-h0);if(v>m)m=v;
 }
 return m;
}
// Even coverage should not mean fields perched on slopes, so each chosen spot
// settles onto the flattest ground within a couple of units of itself. That is
// far too small a move to disturb the spread.
function cinderSettle(body,n,gap,level){
 let best=n,bestV=cinderRough(body,n);
 for(let i=0;i<28;i++){
  const a=cRand()*6.283,rr=Math.sqrt(cRand())*2.6;
  const q=offsetNormal(n,Math.cos(a)*rr,Math.sin(a)*rr).normalize();
  if(!cinderClear(body,q,gap,level))continue;
  const v=cinderRough(body,q);
  if(v<bestV){bestV=v;best=q}
 }
 return best;
}
function farthestFirst(pool,count){
 const chosen=[];
 if(!pool.length)return chosen;
 pool=pool.slice();
 // Start nearest the landing, so the first fields are found on the first walk.
 let first=0;
 for(let i=1;i<pool.length;i++)
  if(distance(pool[i],CINDER_LANDING)<distance(pool[first],CINDER_LANDING))first=i;
 chosen.push(pool.splice(first,1)[0]);
 while(chosen.length<count&&pool.length){
  let best=0,bestD=-1;
  for(let i=0;i<pool.length;i++){
   let d=Infinity;
   for(const c of chosen){const e=distance(pool[i],c);if(e<d)d=e}
   if(d>bestD){bestD=d;best=i}
  }
  chosen.push(pool.splice(best,1)[0]);
 }
 return chosen;
}
// Deposits. Reuses buildOre untouched, so the approved mineral silhouettes for
// Sulphur, Obsidian and Ember come through exactly as designed.
function cinderDeposit(body,n,type){
 const g=new THREE.Group();
 g.position.copy(ground(n,0,body));
 g.quaternion.setFromUnitVectors(UP,n);
 worlds[body].details.add(g);
 cyl(1.38,1.68,1.5,'#43343a',g,0,-.62,0,9);
 // buildOre keys its own private RNG off (x,z); these synthetic coordinates sit
 // far outside the chart range the existing fields use, so nothing collides.
 const x=200+body*40+n.x*37,z=200+body*40+n.z*37;
 const built=buildOre(g,type,x,z,false);
 let iceShell=null;
 if(isFrozenBody(body)){
  iceShell=new THREE.Group();g.add(iceShell);
  for(let i=0;i<7;i++){
   const r=.55+Math.random()*.6;
   const m=mesh(new THREE.IcosahedronGeometry(r,0),'#cfe9fb',iceShell);
   m.material=new THREE.MeshStandardMaterial({color:'#cfe9fb',flatShading:true,
    transparent:true,opacity:.78,roughness:.25,metalness:.05});
   lightMaterial(m.material);
   m.position.set((Math.random()-.5)*1.5,.25+Math.random()*.85,(Math.random()-.5)*1.5);
   m.rotation.set(Math.random()*6,Math.random()*6,Math.random()*6);
  }
 }
 const ring=mesh(new THREE.TorusGeometry(1.75,.05,5,40),colors[type],g);
 ring.rotation.x=Math.PI/2;ring.position.y=.14;ring.visible=false;
 const d={x,z,type,g,ring,ore:built,iceShell,ice:iceShell?1:0,total:30,regrowth:45,remaining:30,readyAt:0,
  seen:false,worked:false,n:n.clone(),region:body};
 cacheOre(d);
 deposits.push(d);blockers.push({n:n.clone(),r:.95,field:d});
 return d;
}

// Scenery. Counts are deliberately modest - a planet's props are a few hundred
// triangles of cached materials, not a particle system.
// ---------------------------------------------------------------------------
// PYRRHA - living volcanic activity.
//
// Lava pools sit in basins cinderSurface already dished out for them, so the
// melt is contained by rock rather than painted on top of it. Vents cycle
// idle -> warning -> erupting -> settling on their own clocks.
//
// Everything animated here only ticks while Pyrrha is the active world; on any
// other planet tickPyrrha returns on its first line.
// ---------------------------------------------------------------------------
const lavaPools=[],lavaVents=[],lavaBits=[];
const LAVA_HOT='#ff7a10',LAVA_CORE='#fff4b8',LAVA_DEEP='#9e1c04',LAVA_CRUST='#35353a';
const VENT_IDLE=[16,27],VENT_WARN=3.2,VENT_ERUPT=2.4,VENT_BLAST=4.6,VENT_HIT=VENT_BLAST*1.9;

// An irregular molten surface: a fan with a jittered rim, dished slightly so it
// reads as liquid sitting in a hollow, and coloured from deep red at the edge
// through orange to a bright yellow core.
function lavaSurfaceGeo(radius,seedRng){
 const seg=16,pos=[],col=[],idx=[];
 const edge=new THREE.Color(LAVA_DEEP),mid=new THREE.Color(LAVA_HOT),core=new THREE.Color(LAVA_CORE);
 pos.push(0,.10,0);col.push(core.r,core.g,core.b);
 const radii=[];
 for(let i=0;i<seg;i++)radii.push(radius*(.74+seedRng()*.42));
 for(let i=0;i<seg;i++){
  // Smooth the outline so the rim undulates instead of spiking.
  const r=(radii[i]*2+radii[(i+1)%seg]+radii[(i+seg-1)%seg])/4;
  const a=i/seg*Math.PI*2;
  pos.push(Math.cos(a)*r,-.04,Math.sin(a)*r);
  const c=edge.clone().lerp(mid,i%4===0?.55:.14);col.push(c.r,c.g,c.b);
 }
 // A mid ring keeps the gradient readable at gameplay camera distance.
 for(let i=0;i<seg;i++){
  const r=(radii[i]*2+radii[(i+1)%seg]+radii[(i+seg-1)%seg])/4*.52;
  const a=i/seg*Math.PI*2;
  pos.push(Math.cos(a)*r,.05,Math.sin(a)*r);
  const c=mid.clone().lerp(core,i%3===0?.85:.5);col.push(c.r,c.g,c.b);
 }
 for(let i=0;i<seg;i++){const j=(i+1)%seg;
  idx.push(0,1+seg+j,1+seg+i);            // centre to mid ring
  idx.push(1+seg+i,1+seg+j,1+j);          // mid ring to rim
  idx.push(1+seg+i,1+j,1+i);
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
 geo.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
 geo.setIndex(idx);geo.computeVertexNormals();
 return geo;
}
// Lava gets its own material per pool so brightness can breathe independently.
function lavaMaterial(){
 // DoubleSide: the fan is generated, so its winding depends on which way the
 // rim runs. Rather than depend on that, draw both faces - these are eleven
 // small meshes and the melt must never vanish because a triangle faced down.
 return lightMaterial(new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,
  side:THREE.DoubleSide,roughness:.5,
  emissive:new THREE.Color(LAVA_HOT),emissiveIntensity:.62}));
}
// A grey volcanic cone with lava running down its flanks and a glowing crater -
// the silhouette the low-poly volcano packs are built around. The streaks are
// flat tapered strips laid on the slope, not tubes, so a cone costs a handful
// of triangles.
function buildVolcanoCone(body,n,scale,rng){
 const R2=rng;
 return cinderProp(body,n,g=>{
  const h=3.0*scale+R2()*1.6,rad=1.5*scale+R2()*.7;
  const cone=mesh(new THREE.ConeGeometry(rad,h,7,1),R2()>.45?'#5c4740':'#473732',g);
  cone.position.y=h*.5;cone.rotation.y=R2()*6;
  // A skirt of fallen rock so the cone meets the ground instead of cutting it.
  // Nothing else: the crater ring and the flow slabs read as decoration stuck
  // on the outside rather than as part of the mountain.
  for(let k=0;k<6;k++){
   const a=k/6*6.283+R2()*.5,sz=rad*(.16+R2()*.12);
   const r=mesh(new THREE.DodecahedronGeometry(sz,0),R2()>.5?'#2f2522':'#413230',g);
   r.position.set(Math.cos(a)*rad*(.95+R2()*.2),sz*.4,Math.sin(a)*rad*(.95+R2()*.2));
   r.rotation.set(R2(),R2()*6,R2());
  }
 },1.35*scale);
}
// Glowing cracks radiating out from a vent, the way heat splits the crust around
// it. Flat strips tapering away from the mouth - cheap, and they read from a
// distance as the ground itself being split open.
function addVentCracks(body,n,r,rng){
 const R2=rng;
 cinderProp(body,n,g=>{
  for(let i=0;i<5+Math.floor(R2()*3);i++){
   const a=R2()*6.283,len=r*(1.9+R2()*2.1),w=r*(.12+R2()*.1);
   const pivot=new THREE.Group();pivot.rotation.y=a;g.add(pivot);
   const crack=mesh(new THREE.ConeGeometry(w,len,3,1),LAVA_HOT,pivot);
   crack.material=mat(LAVA_HOT,true);
   crack.rotation.x=Math.PI/2;      // lay it flat; the pivot points it outward
   crack.position.set(len*.5,.04,0);
   crack.scale.z=.2;                // a split in the crust, not a ridge
  }
 });
}
function buildLavaPool(body,spec){
 const g=new THREE.Group();
 g.position.copy(ground(spec.n,0,body));
 g.quaternion.setFromUnitVectors(UP,spec.n);
 worlds[body].details.add(g);
 let rng=Math.floor(spec.seed*233280)||12345;
 const R2=()=>{rng=(rng*9301+49297)%233280;return rng/233280};
 const surf=new THREE.Mesh(lavaSurfaceGeo(spec.r*.92,R2),lavaMaterial());
 const fill=spec.depth*1.02;         // melt level above the basin floor
 surf.position.y=fill;g.add(surf);
 // Chunky cooled rock around the lip, varied so no two pools read the same.
 const rim=[];
 for(let i=0;i<13;i++){
  const a=i/13*Math.PI*2+R2()*.3,rr=spec.r*(1.02+R2()*.16);
  const sz=spec.r*(.17+R2()*.17);
  const m=mesh(new THREE.DodecahedronGeometry(sz,0),R2()>.45?LAVA_CRUST:'#4a4a50',g);
  m.position.set(Math.cos(a)*rr,spec.depth*.46+sz*.3,Math.sin(a)*rr);
  m.rotation.set(R2(),R2()*6,R2());m.scale.y=.6+R2()*.7;
  rim.push(m);
 }
 // Crust plates floating on the melt - they drift, which is most of the motion.
 const plates=[];
 for(let i=0;i<3;i++){
  const sz=spec.r*(.22+R2()*.2);
  const m=mesh(new THREE.DodecahedronGeometry(sz,0),LAVA_CRUST,g);
  m.scale.set(1.3,.22,1.1);
  m.position.set((R2()-.5)*spec.r,fill+.04,(R2()-.5)*spec.r);
  plates.push({m,a:R2()*6.283,r:spec.r*(.2+R2()*.4),speed:.09+R2()*.13,bob:R2()*6.283});
 }
 // Bubbles: four small blobs that rise, pop and reset.
 const bubbles=[];
 for(let i=0;i<4;i++){
  const m=mesh(new THREE.IcosahedronGeometry(spec.r*.11,0),LAVA_CORE,g);
  m.material=mat(LAVA_CORE,true);
  m.position.set((R2()-.5)*spec.r*.9,fill,(R2()-.5)*spec.r*.9);
  bubbles.push({m,t:R2(),rate:.35+R2()*.5,x:m.position.x,z:m.position.z,base:fill});
 }
 const pool={body,idx:lavaPools.filter(q=>q.body===body).length,
  n:spec.n.clone(),r:spec.r,depth:spec.depth,fill,g,surf,plates,bubbles,glow:R2()*6.283};
 lavaPools.push(pool);
 // Collision matches what you see: the melt is solid to walk into, the rim is not.
 blockers.push({n:spec.n.clone(),r:spec.r*.94,region:body,lava:pool});
 return pool;
}
function buildLavaVent(body,spec){
 const g=new THREE.Group();
 g.position.copy(ground(spec.n,0,body));
 g.quaternion.setFromUnitVectors(UP,spec.n);
 worlds[body].details.add(g);
 let rng=Math.floor(spec.seed*233280)||12345;
 const R2=()=>{rng=(rng*9301+49297)%233280;return rng/233280};
 // A rocky throat rather than a hole: angular slabs leaning inward.
 for(let i=0;i<9;i++){
  const a=i/9*Math.PI*2+R2()*.2,rr=spec.r*(1.05+R2()*.2);
  const h=spec.r*(.55+R2()*.75);
  const m=mesh(new THREE.ConeGeometry(spec.r*(.26+R2()*.14),h,4,1),R2()>.5?'#34272b':'#4a2f2c',g);
  m.position.set(Math.cos(a)*rr,h*.4-spec.depth*.15,Math.sin(a)*rr);
  m.rotation.set(Math.sin(a)*.34,a,-Math.cos(a)*.34);
 }
 const mouth=new THREE.Mesh(lavaSurfaceGeo(spec.r*.78,R2),lavaMaterial());
 mouth.position.y=spec.depth*.62;g.add(mouth);
 const vent={body,n:spec.n.clone(),r:spec.r,g,mouth,
  state:'idle',timer:VENT_IDLE[0]+spec.phase*(VENT_IDLE[1]-VENT_IDLE[0]),warned:false};
 lavaVents.push(vent);
 blockers.push({n:spec.n.clone(),r:spec.r*.86,region:body});
 return vent;
}
// A fragment of thrown lava. Reuses the shard physics the giant formations use.
function lavaFragment(vent){
 const up=vent.n;
 const m=mesh(new THREE.TetrahedronGeometry(.17+Math.random()*.2,0),
  Math.random()>.45?LAVA_HOT:LAVA_CORE,worlds[vent.body].details);
 m.material=mat(Math.random()>.45?LAVA_HOT:LAVA_CORE,true);
 m.position.copy(ground(vent.n,.4,vent.body));
 const a=Math.random()*6.283,spread=1.6+Math.random()*2.6;
 const t1=new THREE.Vector3(1,0,0).projectOnPlane(up).normalize();
 const t2=new THREE.Vector3().crossVectors(up,t1);
 const v=up.clone().multiplyScalar(6.5+Math.random()*4.5)
  .addScaledVector(t1,Math.cos(a)*spread).addScaledVector(t2,Math.sin(a)*spread);
 lavaBits.push({body:vent.body,m,v,n:up.clone(),life:1.5+Math.random()*.9});
}
// Scatter: a SMALL part of what Sprocket is carrying lands on reachable ground
// nearby. Quantities are conserved exactly - what leaves the pack is what the
// drops hold, and drops are the same pickups the rest of the game already uses.
const ERUPT_SCATTER=.14;
function scatterPack(vent){
 const carried=cargo.reduce((a,b)=>a+b,0);
 if(carried<=.01)return 0;
 let moved=0;
 for(let t=0;t<names.length;t++){
  const give=cargo[t]*ERUPT_SCATTER;
  if(give<=.01)continue;
  cargo[t]-=give;moved+=give;
  // Spread each mineral over a couple of spots so it is worth walking back for.
  const parts=give>40?2:1;
  for(let k=0;k<parts;k++){
   let spot=null;
   for(let tries=0;tries<24;tries++){
    const a=Math.random()*6.283,rr=VENT_BLAST*(.55+Math.random()*.7);
    const c=offsetNormal(vent.n,Math.cos(a)*rr,Math.sin(a)*rr);
    if(canStand(c,vent.body)){spot=c;break}
   }
   if(!spot)spot=canStand(player.n,vent.body)?player.n.clone():vent.n.clone();
   const d={body:vent.body,n:spot,type:t,amount:give/parts};
   dropMesh(d);drops.push(d);
  }
 }
 return moved;
}
function eruptionWarning(vent){
 if(activeRegion!==vent.body)return;
 sound(210,.25);
}
function tickPyrrha(dt){
 // Nothing here runs unless Pyrrha is the world being played.
 if(activeRegion!==PYRRHA&&!lavaBits.length)return;
 if(activeRegion===PYRRHA){
  for(const p of lavaPools){
   p.glow+=dt*1.35;
   p.surf.material.emissiveIntensity=.64+Math.sin(p.glow)*.16;
   for(const pl of p.plates){
    pl.a+=dt*pl.speed;pl.bob+=dt*1.7;
    pl.m.position.x=Math.cos(pl.a)*pl.r;
    pl.m.position.z=Math.sin(pl.a)*pl.r;
    pl.m.position.y=p.fill+.04+Math.sin(pl.bob)*.05;
    pl.m.rotation.y=pl.a*.6;
   }
   for(const b of p.bubbles){
    b.t+=dt*b.rate;
    if(b.t>=1){b.t=0;b.x=(Math.random()-.5)*p.r*.9;b.z=(Math.random()-.5)*p.r*.9}
    const e=Math.sin(b.t*Math.PI);
    b.m.position.set(b.x,b.base+e*.42,b.z);
    b.m.scale.setScalar(.35+e*.9);
   }
  }
  for(const v of lavaVents){
   v.timer-=dt;
   if(v.state==='idle'){
    v.mouth.material.emissiveIntensity=.38+Math.sin(time*1.6+v.n.x*9)*.1;
    if(v.timer<=VENT_WARN&&!v.warned){v.warned=true;eruptionWarning(v)}
    if(v.timer<=0){v.state='erupt';v.timer=VENT_ERUPT;v.fired=false}
    else if(v.timer<=VENT_WARN){
     // Build-up: the throat brightens and the whole vent shivers.
     const k=1-v.timer/VENT_WARN;
     v.mouth.material.emissiveIntensity=.45+k*1.5;
     v.g.position.copy(ground(v.n,0,v.body)).addScaledVector(
      new THREE.Vector3(Math.sin(time*46),0,Math.cos(time*39)),k*.1);
     if(Math.random()<dt*10*k)burst(ground(v.n,.5,v.body),LAVA_CORE,2);
    }
   }else if(v.state==='erupt'){
    v.mouth.material.emissiveIntensity=1.75;
    if(!v.fired){
     v.fired=true;sound(120,.4);
     for(let i=0;i<13;i++)lavaFragment(v);
     burst(ground(v.n,.8,v.body),LAVA_HOT,10);
     if(distance(player.n,v.n)<VENT_HIT){
      const lost=scatterPack(v);
      if(lost>.01){toast('Caught in the blast · '+fmt(lost)+' scattered nearby');saveGame()}
     }
    }
    if(v.timer<=0){
     v.state='idle';v.warned=false;
     v.timer=VENT_IDLE[0]+Math.random()*(VENT_IDLE[1]-VENT_IDLE[0]);
     v.g.position.copy(ground(v.n,0,v.body));
    }
   }
  }
 }
 for(let i=lavaBits.length-1;i>=0;i--){
  const b=lavaBits[i];b.life-=dt;
  b.v.addScaledVector(b.n||player.n,b.steam?dt*.6:-dt*13);
  b.m.position.addScaledVector(b.v,dt);
  b.m.rotation.x+=dt*6;b.m.rotation.z+=dt*4;
  b.m.scale.multiplyScalar(Math.max(.02,1-dt*.55));
  if(b.life<=0){worlds[b.body].details.remove(b.m);b.m.geometry.dispose();lavaBits.splice(i,1)}
 }
}
// ---------------------------------------------------------------------------
// THERAXIS - water, and Obsidian made by cooling lava.
//
// Obsidian is NOT a seam on Theraxis. Its five fields are the same five deposit
// records that have always been in the list - same indices, same type, so no
// save migration - but they are bound to the lava pools, hold nothing while the
// melt is molten, and only carry ore after water has been poured on it.
//
// Each pool owns its state, so the future water-carrying helpers can drive the
// very same objects rather than a parallel mechanic.
// ---------------------------------------------------------------------------
const THERAXIS=7,IGNARA=8,OBSIDIAN=11;
const LAVA_HAUL=35;   // a pool yields 45; bank that rather than wait for a 50th unit
const WATER_FILL_SECONDS=2,WATER_REACH=3.2,LAVA_REACH=3.6;
const LAVA_COOL_SECONDS=2.8;      // pour -> solid, the visible cooling beat
const OBSIDIAN_YIELD=45;          // units per cooled pool; tune after playtesting
const LAVA_REGEN_SECONDS=90;      // molten again this long after the last chunk
const WATER_DEEP='#0d6478',WATER_MID='#19a8bd',WATER_BRIGHT='#6fe3e0',WATER_ROCK='#243238';
const waterSources=[],ventPlumes=[];
let waterTool=false,waterLoad=0,waterFilling=0;

function waterMaterial(){
 return lightMaterial(new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,
  side:THREE.DoubleSide,roughness:.18,metalness:.22,
  emissive:new THREE.Color(WATER_DEEP),emissiveIntensity:.07}));
}
function buildWaterSource(body,spec){
 const g=new THREE.Group();
 g.position.copy(ground(spec.n,0,body));
 g.quaternion.setFromUnitVectors(UP,spec.n);
 worlds[body].details.add(g);
 let rng=Math.floor(spec.seed*233280)||4321;
 const R2=()=>{rng=(rng*9301+49297)%233280;return rng/233280};
 // Same irregular fan the lava uses, in spring colours.
 const geo=lavaSurfaceGeo(spec.r*.9,R2);
 const col=geo.attributes.color,deep=new THREE.Color(WATER_DEEP),
       mid=new THREE.Color(WATER_MID),bright=new THREE.Color(WATER_BRIGHT);
 for(let i=0;i<col.count;i++){
  // shore -> body -> centre, so the pool has depth instead of one flat blue.
  const c=i===0?bright.clone():i<=16?deep.clone().lerp(mid,.18):mid.clone().lerp(bright,.42);
  col.setXYZ(i,c.r,c.g,c.b);
 }
 const fill=spec.depth*.76;
 const surf=new THREE.Mesh(geo,waterMaterial());
 surf.position.y=fill;g.add(surf);
 // A pale mineral terrace ringing the pool, the way a real hot spring
 // leaves sinter behind - it marries the water into the dark ground.
 for(let i=0;i<10;i++){
  const a=i/10*Math.PI*2+R2()*.4,rr=spec.r*(1.26+R2()*.22),sz=spec.r*(.2+R2()*.16);
  const m=mesh(new THREE.DodecahedronGeometry(sz,0),R2()>.5?'#9aa8a2':'#7d8c88',g);
  m.position.set(Math.cos(a)*rr,spec.depth*.4,Math.sin(a)*rr);
  m.rotation.set(R2()*.3,R2()*6,R2()*.3);m.scale.y=.28+R2()*.22;
 }
 // Low-poly rocky shoreline.
 for(let i=0;i<12;i++){
  const a=i/12*Math.PI*2+R2()*.3,rr=spec.r*(1.03+R2()*.15),sz=spec.r*(.16+R2()*.16);
  const m=mesh(new THREE.DodecahedronGeometry(sz,0),R2()>.5?'#241d20':'#332a2c',g);
  m.position.set(Math.cos(a)*rr,spec.depth*.58+sz*.3,Math.sin(a)*rr);
  m.rotation.set(R2(),R2()*6,R2());m.scale.y=.6+R2()*.6;
 }
 // Steam wisps drifting off the surface.
 const steam=[];
 for(let i=0;i<4;i++){
  const m=mesh(new THREE.IcosahedronGeometry(spec.r*.17,0),'#cfe9ea',g);
  m.material=mat('#cfe9ea');
  steam.push({m,t:R2(),rate:.22+R2()*.22,x:(R2()-.5)*spec.r,z:(R2()-.5)*spec.r,base:fill});
 }
 const src={body,n:spec.n.clone(),r:spec.r,depth:spec.depth,fill,g,surf,steam,ripple:R2()*6.283};
 waterSources.push(src);
 blockers.push({n:spec.n.clone(),r:spec.r*.92,region:body,water:src});
 return src;
}

// The Obsidian forms in the pool itself - the melt turns to glass where it lay.
// The pool's own collision already makes the middle solid, exactly like every
// other deposit's footprint, so you walk up to the rim and mine it from there.
function poolFieldSpot(pool){return pool.n.clone()}
// Move a field without touching its index: saves key fields by position in the
// array, never by coordinates, so relocating one is free.
function relocateField(d,n,body){
 d.n=n.clone();
 d.g.position.copy(ground(n,0,body));
 d.g.quaternion.setFromUnitVectors(UP,n);
 const bl=blockers.find(b=>b.field===d);
 if(bl)bl.n=n.clone();
}
function setFieldOreVisible(d,on){for(const m of d.ore)m.visible=on;if(d.ring)d.ring.visible=false}

// Obsidian is never a seam. On every Cinder world its deposits are bound to
// lava pools and hold nothing until water has been poured on the melt.
function bindCinderObsidian(body){
 const pools=lavaPools.filter(p=>p.body===body);
 const fields=deposits.filter(d=>d.region===body&&d.type===OBSIDIAN);
 for(let i=0;i<pools.length&&i<fields.length;i++){
  const p=pools[i],d=fields[i];
  relocateField(d,poolFieldSpot(p),body);
  d.lava=p;p.field=d;
  d.total=OBSIDIAN_YIELD;d.remaining=0;d.worked=false;
  // Natural regen skips lava fields, so regrowth only feeds the offline
  // ceiling: one pool yields OBSIDIAN_YIELD per cool-and-refill cycle.
  d.regrowth=LAVA_REGEN_SECONDS+LAVA_COOL_SECONDS;
  setFieldOreVisible(d,false);
  p.state='molten';p.timer=0;
 }
 // Any Obsidian field beyond the pool count would be an ordinary seam, which is
 // exactly what this mechanic replaces - fold it into the local Sulphur instead.
 for(let i=pools.length;i<fields.length;i++){fields[i].type=10;rebuildOre(fields[i])}
 // A pool with no field is scenery you can pour into for nothing. Give the
 // spares their own Obsidian, appended so every saved field index still holds.
 for(let i=fields.length;i<pools.length;i++){
  const p=pools[i],d=cinderDeposit(body,poolFieldSpot(p),OBSIDIAN);
  d.lava=p;p.field=d;
  d.total=OBSIDIAN_YIELD;d.remaining=0;d.worked=false;d.seen=false;
  d.regrowth=LAVA_REGEN_SECONDS+LAVA_COOL_SECONDS;
  setFieldOreVisible(d,false);
  p.state='molten';p.timer=0;
 }
}

// --- the loop ------------------------------------------------------------
const nearWater=()=>flight?null
 :waterSources.find(w=>w.body===activeRegion&&distance(player.n,w.n)<w.r+WATER_REACH)||null;
const nearLavaPool=()=>!flight&&regions[activeRegion]?.cinder!==undefined
 ? lavaPools.find(p=>p.body===activeRegion&&p.field&&distance(player.n,p.n)<p.r+LAVA_REACH)||null : null;
const canFillWater=()=>!!waterTool&&waterLoad<1&&!!nearWater();
const canPourWater=()=>{const p=nearLavaPool();return !!waterTool&&waterLoad>=1&&!!p&&p.state==='molten'};

function startFillWater(){
 if(!canFillWater()||waterFilling>0)return;
 waterFilling=WATER_FILL_SECONDS;
 sound(420,.2);
}
function pourWater(){
 const p=nearLavaPool();
 if(!waterTool||waterLoad<1||!p||p.state!=='molten')return;
 waterLoad=0;p.state='cooling';p.timer=LAVA_COOL_SECONDS;
 burst(ground(p.n,.8,p.body),WATER_BRIGHT,14);
 for(let i=0;i<10;i++)steamPuff(p);
 sound(300,.5);
 toast('Water poured · the melt is cooling');
 saveGame();updateUI();
}
// A helper carries its own container, so it pours without touching Sprocket's.
// Everything after the pour is the pool's existing state machine: cooling, then
// obsidian, then regen - the same cycle a hand-poured pool runs through.
function botPour(pool){
 if(!pool||pool.state!=='molten')return false;
 pool.state='cooling';pool.timer=LAVA_COOL_SECONDS;
 if(activeRegion===pool.body){
  burst(ground(pool.n,.8,pool.body),WATER_BRIGHT,12);
  for(let i=0;i<6;i++)steamPuff(pool);
  sound(300,.4);
 }
 saveGame();
 return true;
}
// A helper carrying water shows it, so a trip to the spring is legible.
function setBotCarry(bot,wet){
 if(!bot.cargo)return;
 bot.cargo.material=wet?mat(WATER_BRIGHT,true):mat(colors[bot.type]);
 bot.cargo.scale.y=wet?1.25:1+bot.accrued/50;
}
function nearestSpring(body,from){
 let best=null,bd=Infinity;
 for(const w of waterSources){
  if(w.body!==body)continue;
  const d=distance(from,w.n);
  if(d<bd){bd=d;best=w}
 }
 return best;
}
function steamPuff(p){
 const m=mesh(new THREE.IcosahedronGeometry(.26+Math.random()*.3,0),'#e2f4f4',worlds[p.body].details);
 m.material=mat('#e2f4f4');
 m.position.copy(ground(p.n,.5,p.body));
 const up=p.n,a=Math.random()*6.283,spread=.9+Math.random()*1.5;
 const t1=new THREE.Vector3(1,0,0).projectOnPlane(up).normalize();
 const t2=new THREE.Vector3().crossVectors(up,t1);
 const v=up.clone().multiplyScalar(1.6+Math.random()*1.6)
  .addScaledVector(t1,Math.cos(a)*spread).addScaledVector(t2,Math.sin(a)*spread);
 lavaBits.push({body:p.body,m,v,n:up.clone(),life:1.1+Math.random()*.8,steam:true});
}
// Molten <-> solid is one number, so the pool can fade either way.
function setPoolHeat(p,heat){
 p.heat=heat;
 const m=p.surf.material;
 m.emissiveIntensity=.64*heat;
 m.color.setRGB(1,1,1).lerp(new THREE.Color('#2a2026'),1-heat);
 for(const b of p.bubbles)b.m.visible=heat>.35;
 for(const pl of p.plates)pl.m.visible=heat>.15;
}
// Pool state survives reload and travel. A half-worked seam keeps exactly the
// ore it had - the field's own remaining is saved like every other field - and a
// regenerating pool keeps its remaining countdown rather than restarting it,
// which is what stops a reload from being worth anything.
function restoreLavaPools(saved){
 const rows=Array.isArray(saved)?saved:[];
 // Older saves stored a bare positional list; match those by position, and
 // anything written since by its body and per-body index.
 const keyed=rows.some(r=>r&&Number.isFinite(r.body));
 lavaPools.forEach((p,i)=>{
  if(!p.field){setPoolHeat(p,1);return}
  const o=(keyed?rows.find(r=>r&&r.body===p.body&&r.i===p.idx):rows[i])||{};
  const state=['molten','cooling','obsidian','regen'].includes(o.state)?o.state:'molten';
  const timer=Number.isFinite(o.timer)?Math.max(0,o.timer):0;
  p.state=state;p.timer=timer;
  if(state==='obsidian'){
   // Trust the field's own saved remaining; if it came back empty the seam is
   // finished, so fall through to regenerating rather than handing out a refill.
   if(p.field.remaining>.001){setFieldOreVisible(p.field,true);setPoolHeat(p,0);p.field.seen=true}
   else{p.state='regen';p.timer=LAVA_REGEN_SECONDS;setFieldOreVisible(p.field,false);setPoolHeat(p,0)}
  }else if(state==='cooling'){
   p.timer=Math.min(timer,LAVA_COOL_SECONDS)||LAVA_COOL_SECONDS;
   p.field.remaining=0;setFieldOreVisible(p.field,false);setPoolHeat(p,p.timer/LAVA_COOL_SECONDS);
  }else if(state==='regen'){
   p.timer=Math.min(timer,LAVA_REGEN_SECONDS);
   p.field.remaining=0;setFieldOreVisible(p.field,false);
   setPoolHeat(p,0);
  }else{
   p.field.remaining=0;setFieldOreVisible(p.field,false);setPoolHeat(p,1);
  }
 });
}
// --- Thermal Water Carrier ------------------------------------------------
const waterToolAfford=()=>reachableGood('ingots')>=WATERTOOL.ingots&&canPayGlobal(WATERTOOL.cost);
function buyWaterTool(){
 if(waterTool||!nearBase()||!waterToolAfford())return;
 payGlobal(WATERTOOL.cost,'Thermal Water Carrier');   // GLOBAL: Sprocket carries it
 commitGoodPurchase(planGoodPurchase(activeRegion,'ingots',WATERTOOL.ingots));
 waterTool=true;waterLoad=0;
 burst(ground(player.n,1.1),WATER_BRIGHT,18);sound(700,.4);
 toast('Thermal Water Carrier ready · fill it at a spring on Theraxis');
 saveGame();updateUI();
}
// The Workshop row that makes torches, and the world button that puts one down.
function updateTorchUI(){
 const row=$('ws-torch'),btn=$('torch-buy'),note=$('torch-note');
 // Only worth showing once the frozen worlds are actually in reach.
 const relevant=isFrozenBody(activeRegion)||visited.has(regions[VEYLORN_FIRST].name);
 row.hidden=!relevant;
 if(relevant){
  const html='<span class="chips">'
   +stockChip('Ingots','Aluminum Ingots','#f6d36a',TORCH.ingots,ingots,'ingot')+'</span>'
   +costChips(TORCH.cost)
   +'<span class="off-cost-note">Builds '+TORCH.batch+' torches \u00b7 yours to keep'
     +' \u00b7 in the rack: '+torchStock+' charged'+(torchSpent?', '+torchSpent+' empty':'')
     +' \u00b7 recharges at a pad for '+fmt(TORCH.fuelAmount)+' ember each</span>';
  if(note.innerHTML!==html)note.innerHTML=html;
  btn.disabled=!nearBase()||!torchAfford();
  $('torch-label').textContent=nearBase()?'Manufacture '+TORCH.batch+' torches':'Return to the pad to manufacture';
 }
 const place=$('torch-place');
 place.hidden=!isFrozenBody(activeRegion)||flight||watchConstruction;
 if(place.hidden)return;
 const why=torchRefusal();
 place.disabled=!!why;
 $('torch-place-label').innerHTML=why
  ? why
  : 'Place torch<br>'+torchStock+' left \u00b7 '+handTorchesOn(activeRegion)+'/'+TORCH.max+' lit';
}
// The clock reads the same play_seconds the exported report does, so what you
// watch on screen and what a balance pass measures can never disagree.
// ACTIVE PLAY. The clock should measure time you were actually playing, not
// time the window happened to be open. Any input keeps it running; twenty
// seconds without one stops it. Mining, flying and watching a build count
// regardless - you are waiting on the game there, not away from it.
const IDLE_AFTER=20;
let lastInput=0;
const noteInput=()=>{lastInput=time};
for(const ev of ['keydown','pointerdown','pointermove','wheel','touchstart'])
 addEventListener(ev,noteInput,{passive:true});
const BUSY=new Set(['mining','shuttle','watching construction','investigating']);
const playing=activity=>BUSY.has(activity)||time-lastInput<IDLE_AFTER;
let playClockRunning=true;
function updatePlayClock(){
 const el=$('playclock-time');
 const secs=Math.floor(telemetry.data?.play_seconds||0);
 const txt=Math.floor(secs/3600)+':'+String(Math.floor(secs/60)%60).padStart(2,'0')
  +':'+String(secs%60).padStart(2,'0');
 if(el.textContent!==txt)el.textContent=txt;
 const on=playClockRunning;
 const label=$('playclock');
 if(label.dataset.state!==(on?'on':'off'))label.dataset.state=on?'on':'off';
 const word=on?'played':'paused';
 const em=$('playclock-word');
 if(em.textContent!==word)em.textContent=word;
}
function updateRefineryUI(){
 const row=$('ws-refinery'),buy=$('refinery-buy'),note=$('refinery-note'),go=$('refine-fuel');
 // Shipping needs no fuel any more, so there is nothing to refine.
 row.hidden=true;return;
 // Worth showing once the freighter is a real prospect.
 const relevant=refinery||padState.built||shipState.built;
 row.hidden=!relevant;
 if(!relevant)return;
 const html=refinery
  ? '<span class="off-cost-note">Built · '+fmt(fuelCells)+' fuel in the tanks · '
    +fmt(REFINERY.plasma)+' plasma makes '+fmt(REFINERY.per)+' · '
    +fmt(plasmaOnHand())+' plasma across your network</span>'
  : '<span class="chips">'
    +stockChip('Ingots','Aluminum Ingots','#f6d36a',REFINERY.ingots,ingots,'ingot')+'</span>'
    +costChips(REFINERY.cost);
 if(note.innerHTML!==html)note.innerHTML=html;
 buy.hidden=refinery;
 if(!buy.hidden){
  const why=refineryRefusal();
  buy.disabled=!!why;
  $('refinery-label').textContent=why||'Build the Fuel Refinery';
 }
 go.hidden=!refinery;
 if(!go.hidden){
  const short=plasmaOnHand()<REFINERY.plasma;
  go.disabled=!nearBase()||short;
  $('refine-fuel-label').textContent=!nearBase()?'Return to a landing pad'
   :short?'Needs '+fmt(REFINERY.plasma)+' plasma · mined on Prismara'
   :'Refine '+fmt(REFINERY.per)+' fuel · '+fmt(REFINERY.plasma)+' plasma';
 }
}
function updateStokerUI(){
 const row=$('ws-stoker'),btn=$('stoker-buy'),note=$('stoker-note');
 const relevant=isFrozenBody(activeRegion)||visited.has(regions[VEYLORN_FIRST].name);
 row.hidden=!relevant;
 if(!relevant)return;
 const here=isFrozenBody(activeRegion)?stokerOn(activeRegion):null;
 const ember=isFrozenBody(activeRegion)?localRaw(activeRegion,STOKER.fuel):0;
 const html='<span class="chips">'
  +stockChip('Ingots','Aluminum Ingots','#f6d36a',STOKER.ingots,ingots,'ingot')+'</span>'
  +costChips(pledgeShortfall('stoker',STOKER.cost))
  +'<span class="off-cost-note">'
   +(here
     ? (here.dry
        ? 'Working this world · <b>out of ember</b> · ship some here'
        : 'Working this world · keeping '+STOKER.torches+' seams open')
       +' · burns '+STOKER.emberPerMin+' ember a minute · '+fmt(ember)+' stored here'
     : 'One per frozen world · keeps '+STOKER.torches+' seams thawed so your crew keeps'
       +' earning after you fly home · burns '+STOKER.emberPerMin+' ember a minute'
       +' from that planet’s own store')
  +'</span>';
 if(note.innerHTML!==html)note.innerHTML=html;
 const why=stokerRefusal();
 btn.disabled=!!why||!stokerAfford();
 $('stoker-label').textContent=here?'Already working here':(why||'Assemble thermal support helper');
}
function updateWaterUI(){
 const row=$('ws-water'),btn=$('water-buy'),note=$('water-note');
 row.hidden=!(waterTool||[PYRRHA,THERAXIS,IGNARA].some(b=>visited.has(regions[b].name)));
 if(!row.hidden){
  if(waterTool)note.innerHTML='<span class="off-cost-note">✓ Built · '+(waterLoad>=1?'carrying water':'empty')+'</span>';
  else note.innerHTML=costGrid(WATERTOOL.cost,WATERTOOL.ingots);
  btn.hidden=waterTool;btn.disabled=!waterToolAfford()||!nearBase();
  $('water-label').textContent=waterTool?'Built':'Build Thermal Water Carrier';
 }
 // Contextual prompt: the water container only. Everything about the pool
 // itself is already on the mine button, and mining needs no prompting.
 const act=$('water-act');
 const spring=waterTool?nearWater():null,pool=waterTool?nearLavaPool():null;
 let label='',fn=null;
 if(waterFilling>0)label='Filling · '+waterFilling.toFixed(1)+'s';
 else if(spring&&waterLoad<1)label='Stand still to fill the container';
 else if(spring&&waterLoad>=1)label='Container already full';
 else if(pool&&pool.state==='molten'&&waterLoad<1)label='Molten \u00b7 fill the container at a spring first';
 act.hidden=!label;
 if(label){act.textContent=label;act.disabled=!fn;act.onclick=fn||null}
}
function costGrid(cost,ingots){
 let html='<span class="cost-grid"><span>Aluminum Ingots</span><span>'+fmt(reachableGood('ingots'))+
  '</span><span>'+fmt(ingots)+'</span></span>';
 for(let i=0;i<cost.length;i++)if(cost[i])
  html+='<span class="cost-grid"><span>'+names[i]+'</span><span>'+fmt(reachableRaw(i))+
   '</span><span>'+fmt(cost[i])+'</span></span>';
 return html;
}
function tickTheraxis(dt){
 const atSpring=nearWater();
 if(waterFilling>0&&!atSpring){waterFilling=0;toast('Moved away · the container did not fill')}
 else if(waterFilling>0){
  waterFilling=Math.max(0,waterFilling-dt);
  if(waterFilling===0){waterLoad=1;sound(620,.25);
   burst(ground(player.n,.8),WATER_BRIGHT,8);
   toast('Container full · carry it to a lava pool');saveGame()}
 }
 // stillTime is the game's own "standing here" signal, the one hand mining uses.
 else if(waterTool&&waterLoad<1&&atSpring&&stillTime>.2)startFillWater();
 // Carrying water up to molten lava tips it in: the walk is the commitment,
 // and the container is refilled by standing at a spring anyway.
 if(waterLoad>=1&&canPourWater())pourWater();
 for(const p of lavaPools){
  if(!p.field)continue;
  if(p.state==='cooling'){
   p.timer=Math.max(0,p.timer-dt);
   setPoolHeat(p,p.timer/LAVA_COOL_SECONDS);
   if(activeRegion===p.body&&Math.random()<dt*7)steamPuff(p);
   if(p.timer===0){
    p.state='obsidian';
    p.field.remaining=p.field.total;p.field.seen=true;
    setFieldOreVisible(p.field,true);
    if(activeRegion===p.body){
     burst(ground(p.field.n,1,p.body),colors[OBSIDIAN],14);sound(540,.35);
     toast('Obsidian formed · '+fmt(p.field.total)+' ready to mine');
    }
    saveGame();updateUI();
   }
  }else if(p.state==='obsidian'){
   if(p.field.remaining<=.001){
    p.state='regen';p.timer=LAVA_REGEN_SECONDS;
    setFieldOreVisible(p.field,false);
    if(activeRegion===p.body)toast('Seam worked out · the pool is refilling');
    saveGame();updateUI();
   }
  }else if(p.state==='regen'){
   p.timer=Math.max(0,p.timer-dt);
   setPoolHeat(p,0);           // cold until it is full, then molten
   if(p.timer===0){
    p.state='molten';setPoolHeat(p,1);
    if(activeRegion===p.body)toast('The pool is molten again');
    saveGame();updateUI();
   }
  }
 }
 // Spring surfaces: a slow ripple and drifting steam.
 for(const q of ventPlumes)if(q.body===activeRegion){
  q.t+=dt*q.rate;
  if(q.t>=1){q.t=0;q.x=(Math.random()-.5)*.34;q.z=(Math.random()-.5)*.34}
  const e=q.t;
  q.m.position.set(q.x*(1+e*1.6),q.base+e*2.3,q.z*(1+e*1.6));
  q.m.scale.setScalar(.45+e*1.25);
  q.m.material.opacity=.85*(1-e*e);     // thins out as it climbs
 }
 for(const w of waterSources)if(w.body===activeRegion){
  w.ripple+=dt*1.1;
  w.surf.material.emissiveIntensity=.18+Math.sin(w.ripple)*.07;
  w.surf.position.y=w.fill+Math.sin(w.ripple*1.6)*.035;
  for(const st of w.steam){
   st.t+=dt*st.rate;
   if(st.t>=1){st.t=0;st.x=(Math.random()-.5)*w.r;st.z=(Math.random()-.5)*w.r}
   const e=st.t;
   st.m.position.set(st.x,st.base+e*1.5,st.z);
   st.m.scale.setScalar(.35+e*1.1);
   st.m.visible=e<.92;
  }
 }
}
function dressPyrrha(body){
 const pal=CINDER_PALETTE[0];
 // Volcanic cones, lava running down the flanks.
 for(let i=0;i<7;i++){const n=cinderFindSpot(body,3.8,8);if(!n)continue;
  buildVolcanoCone(body,n,.8+cRand()*.6,cRand);}
 const spec=CINDER_TERRAIN[0];
 for(const b of spec.pools)buildLavaPool(body,b);
 for(const v of spec.vents){buildLavaVent(body,v);addVentCracks(body,v.n,v.r,cRand);}
 for(const w of spec.water)buildWaterSource(body,w);
 // Angular rock clusters flanking the pools, so each one is a landmark.
 for(const b of spec.pools)for(let i=0;i<3;i++){
  const a=cRand()*6.283,rr=b.r*(1.5+cRand()*.6);
  const n=offsetNormal(b.n,Math.cos(a)*rr,Math.sin(a)*rr);
  cinderProp(body,n,g=>{const sz=.6+cRand()*.9;
   const m=mesh(new THREE.TetrahedronGeometry(sz*1.4,0),cRand()>.5?'#2f2428':'#58342c',g);
   m.position.y=sz*.5;m.rotation.set(cRand()*.4,cRand()*6,cRand()*.4);},.75);
 }
 for(let i=0;i<26;i++){const n=cinderSpot(5);
  cinderProp(body,n,g=>{const s=.3+cRand()*.6;
   const m=mesh(new THREE.DodecahedronGeometry(s,0),cRand()>.5?'#9c4a2f':'#3f3439',g);
   m.position.y=s*.4;m.rotation.set(cRand(),cRand()*6,cRand());});}
}
function dressTheraxis(body){
 const pal=CINDER_PALETTE[1];
 for(let i=0;i<7;i++){const n=cinderFindSpot(body,3.6,8);if(!n)continue;  // layered shelves
  cinderProp(body,n,g=>{let w=2.4+cRand()*1.4;
   for(let L=0;L<3+Math.floor(cRand()*2);L++){
    const b=box(w,.42,w*.78,L%2?'#2b2326':'#1d1719',g,0,.22+L*.42,0);
    b.rotation.y=cRand()*.6;w*=.76;}
   // A warm crust on top, the colour cooled lava actually goes.
   const cap=mesh(new THREE.TetrahedronGeometry(.8,0),'#8a5134',g);
   cap.position.y=.3+3*.42;cap.rotation.y=cRand()*6;
   // A thin seam of still-hot rock in the layering.
   const seam=mesh(new THREE.BoxGeometry(w*1.5,.1,w*1.1),pal.magma,g);
   seam.position.y=.22+.42;seam.material=mat(pal.magma,true);},1.5);}
 const spec=CINDER_TERRAIN[1];
 for(let i=0;i<4;i++){const n=cinderFindSpot(body,3.8,9);if(!n)continue;
  buildVolcanoCone(body,n,.7+cRand()*.5,cRand);}
 for(const b of spec.pools)buildLavaPool(body,b);
 for(const w of spec.water)buildWaterSource(body,w);
 for(let i=0;i<6;i++){const n=cinderFindSpot(body,2.6,8);if(!n)continue;  // steam vents
  cinderProp(body,n,g=>{cyl(.18,.34,.9,'#241d20',g,0,.45,0,7);
   for(let k=0;k<3;k++){
    const puff=mesh(new THREE.IcosahedronGeometry(.3+k*.12,0),'#cfe7e4',g);
    puff.material=new THREE.MeshStandardMaterial({color:'#cfe7e4',flatShading:true,
     roughness:.9,transparent:true,opacity:.85});
    lightMaterial(puff.material);
    // Each puff starts partway up the column so the plume reads as continuous
    // rather than three blobs leaving together.
    ventPlumes.push({m:puff,body,t:k/3,rate:.30+cRand()*.22,
     x:cRand()*.3-.15,z:cRand()*.3-.15,base:.95});
   }},.6);}
 for(let i=0;i<24;i++){const n=cinderSpot(5);
  cinderProp(body,n,g=>{const s=.28+cRand()*.55;
   const m=mesh(new THREE.DodecahedronGeometry(s,0),
    cRand()>.78?'#8a5134':cRand()>.5?'#2b2326':'#1d1719',g);
   m.position.y=s*.4;m.rotation.set(cRand(),cRand()*6,cRand());});}
 // Angular basalt columns, a few deliberate landmarks rather than scatter.
 for(let i=0;i<5;i++){const n=cinderFindSpot(body,3.4,8);if(!n)continue;
  cinderProp(body,n,g=>{for(let k=0;k<3+Math.floor(cRand()*3);k++){
   const a=k*GOLD,rr=.5+cRand()*.7,h=2.2+cRand()*2.4;
   const c=cyl(.42,.46,h,k%3?'#241d20':'#332a2c',g,Math.cos(a)*rr,h*.5,Math.sin(a)*rr,6);
   c.rotation.set(Math.sin(a)*.07,a,-Math.cos(a)*.07);}},1.15);}
 // Glowing cracks in the cooled crust, in a handful of chosen places.
 for(let i=0;i<5;i++){const n=cinderFindSpot(body,2.8,8);if(!n)continue;
  addVentCracks(body,n,.9+cRand()*.5,cRand);}
}
function dressIgnara(body){
 const pal=CINDER_PALETTE[2];
 for(let i=0;i<8;i++){const n=cinderFindSpot(body,3.8,8);if(!n)continue;  // angular monoliths
  cinderProp(body,n,g=>{const h=3.2+cRand()*2.6;
   const m=mesh(new THREE.ConeGeometry(1.25+cRand()*.6,h,5,1),'#2b1222',g);
   m.position.y=h*.5;m.rotation.y=cRand()*6;
   const v=mesh(new THREE.ConeGeometry(.42,h*.5,4,1),pal.magma,g);
   v.position.y=h*.34;v.rotation.y=cRand()*6;v.material=mat(pal.magma,true);},1.5);}
 for(let i=0;i<7;i++){const n=cinderFindSpot(body,3,8);if(!n)continue;    // magma fissures
  cinderProp(body,n,g=>{const len=3+cRand()*3;
   const f=mesh(new THREE.PlaneGeometry(len,.7+cRand()*.5),pal.magma,g);
   f.rotation.x=-Math.PI/2;f.rotation.z=cRand()*6;f.position.y=.06;
   f.material=mat(pal.magma,true);
   for(let k=0;k<3;k++){const c=mesh(new THREE.DodecahedronGeometry(.4+cRand()*.3,0),'#2a1020',g);
    c.position.set((cRand()-.5)*len,.2,(cRand()-.5)*1.6);}});}
 const spec=CINDER_TERRAIN[2];
 for(const b of spec.pools)buildLavaPool(body,b);
 for(const w of spec.water)buildWaterSource(body,w);
 for(let i=0;i<28;i++){const n=cinderSpot(5);
  cinderProp(body,n,g=>{const s=.3+cRand()*.6;
   const m=mesh(new THREE.TetrahedronGeometry(s*1.3,0),cRand()>.55?'#a82540':'#2a1020',g);
   m.position.y=s*.45;m.rotation.set(cRand(),cRand()*6,cRand());});}
}

// VEYLORN scenery. Sparse by intent - these worlds are meant to be crossed, so
// nothing here blocks much, and the interest is in silhouettes against snow.
function frostRocks(body,count,rockCol,capCol){
 for(let i=0;i<count;i++){const n=cinderSpot(5);
  cinderProp(body,n,g=>{const s=.35+cRand()*.7;
   const m=mesh(new THREE.DodecahedronGeometry(s,0),rockCol,g);
   m.position.y=s*.5;m.rotation.set(cRand(),cRand()*6,cRand());
   // A cap of snow on the weather side, which is what makes a rock read as cold.
   const c=mesh(new THREE.DodecahedronGeometry(s*.78,0),capCol,g);
   c.position.set(0,s*.86,0);c.scale.y=.45;c.rotation.y=cRand()*6;});}
}
// Wind-carved drifts: long, low wedges all lying the same way, which is what
// tells you at a glance which way the wind has been blowing.
function snowDrifts(body,count,col,lean){
 for(let i=0;i<count;i++){const n=cinderFindSpot(body,2.4,7,1.1);if(!n)continue;
  cinderProp(body,n,g=>{const len=3+cRand()*5,w=1.1+cRand()*1.4,h=.3+cRand()*.5;
   const m=mesh(new THREE.ConeGeometry(w,len,4,1),col,g);
   m.rotation.x=Math.PI/2;m.rotation.z=lean+(cRand()-.5)*.5;
   m.position.y=h*.5;m.scale.set(1,1,h/w);});}
}
// Angular ice: clustered shards leaning together, tinted by the world's accent.
function iceShards(body,count,col,accent,scale){
 for(let i=0;i<count;i++){const n=cinderFindSpot(body,3,8);if(!n)continue;
  cinderProp(body,n,g=>{const blades=2+Math.floor(cRand()*3);
   for(let b=0;b<blades;b++){const h=(1.6+cRand()*2.6)*scale;
    const m=mesh(new THREE.ConeGeometry((.22+cRand()*.3)*scale,h,4,1),b?col:accent,g);
    m.position.set((cRand()-.5)*1.5,h*.46,(cRand()-.5)*1.5);
    m.rotation.set((cRand()-.5)*.42,cRand()*6,(cRand()-.5)*.42);
    if(!b)m.material=mat(accent,true);}},1.0);}
}
function dressNivara(body){
 const pal=CINDER_PALETTE[3];
 iceShards(body,10,'#dceefb',pal.accent,1);
 snowDrifts(body,16,'#f4fbff',.3);
 frostRocks(body,26,pal.rock,'#eef6ff');
}
function dressIskara(body){
 const pal=CINDER_PALETTE[4];
 // Everything leans one way here: this is the world the wind has shaped.
 snowDrifts(body,26,'#eaf5fb',-.55);
 iceShards(body,8,'#9fd8ea',pal.accent,.9);
 frostRocks(body,22,pal.rock,'#dff0f7');
 for(let i=0;i<9;i++){const n=cinderFindSpot(body,3,8,1.2);if(!n)continue;  // scoured ice plates
  cinderProp(body,n,g=>{const r=1.6+cRand()*2.2;
   const m=mesh(new THREE.CylinderGeometry(r,r*.94,.22,6),'#8fc9e0',g);
   m.position.y=.11;m.rotation.y=cRand()*6;});}
}
function dressCryalis(body){
 const pal=CINDER_PALETTE[5];
 // The showpiece world: taller crystal clusters, and a few that glow.
 iceShards(body,16,'#8fd3f0',pal.accent,1.5);
 for(let i=0;i<7;i++){const n=cinderFindSpot(body,4,9);if(!n)continue;      // crystal landmarks
  cinderProp(body,n,g=>{const h=4+cRand()*3.4;
   const m=mesh(new THREE.ConeGeometry(1+cRand()*.5,h,6,1),'#6fc3ec',g);
   m.position.y=h*.5;m.rotation.y=cRand()*6;
   const core=mesh(new THREE.OctahedronGeometry(.5+cRand()*.3,0),pal.accent,g);
   core.position.y=h*.72;core.material=mat(pal.accent,true);},1.7);}
 snowDrifts(body,14,'#f2fbff',.15);
 frostRocks(body,20,pal.rock,'#e6f4ff');
}
// Mineral mix per planet: the same finite 30-unit fields the rest of the game
// uses, with abundance expressed as how MANY fields a world carries rather than
// by changing any field's economics.
const CINDER_FIELDS=[
 {body:6,dress:dressPyrrha, mix:[[10,12],[8,8],[5,4]]},    // Pyrrha  - sulphur is new here
 {body:7,dress:dressTheraxis,mix:[[11,12],[10,8],[8,4]]},  // Theraxis- obsidian is new here
 {body:8,dress:dressIgnara, mix:[[12,12],[10,8],[8,4]]},   // Ignara  - ember is new here
 {body:9, dress:dressNivara, mix:[[13,12],[7,8],[9,4]]},   // Nivara  - voidglass is new here
 {body:10,dress:dressIskara, mix:[[14,12],[13,8],[9,4]]},  // Iskara  - rime is new here
 {body:11,dress:dressCryalis,mix:[[15,12],[14,8],[13,4]]}  // Cryalis - starmetal is new here
];
function buildCinder(){
 for(const {body,dress,mix} of CINDER_FIELDS){
  if(body===IGNARA_BODY)planIgnaraBridges(15);   // before the land mesh exists
  buildCinderLand(body);
  if(body===IGNARA_BODY)buildIgnaraSea(body);
  dress(body);
  const seamType=t=>t;   // the mix itself decides; obsidian is only listed on the two lava worlds
  // Two fields sit close enough to the landing to be found on the first walk;
  // the rest are spread out, so each world is worth exploring.
  let placed=0,slot=0;
  const spots=farthestFirst(cinderCandidates(body,CINDER_FIELD_GAP,7,CINDER_FIELD_LEVEL),
   mix.reduce((a,[,c])=>a+c,0)).map(n=>cinderSettle(body,n,CINDER_FIELD_GAP,CINDER_FIELD_LEVEL));
  for(const [type,count] of mix)for(let i=0;i<count;i++){
   let n=spots[slot++]||null;
   // Only if the terrain offered too few spots at all.
   if(!n)for(const [gap,away,level] of [[4,6.8,CINDER_FIELD_LEVEL],[2.8,6.6,CINDER_FIELD_LEVEL*1.3]]){
    n=cinderFindSpot(body,gap,away,level);if(n)break;
   }
   if(n&&!fieldFits(n,{region:body}))n=null;
   if(!n)for(const [gap,away,level] of [[2.4,6.4,CINDER_FIELD_LEVEL*1.6],[2.0,6.2,CINDER_FIELD_LEVEL*2.2]]){
    const q=cinderFindSpot(body,gap,away,level);
    if(q&&fieldFits(q,{region:body})){n=q;break}
   }
   if(!n){console.warn('Cinder: no level site for '+names[seamType(type)]+' on body '+body);continue}
   cinderDeposit(body,n,seamType(type));placed++;
  }
  if(body===IGNARA_BODY)bindCinderObsidian(THERAXIS);   // the only world that makes Obsidian
 }
 settleCinderFields();
}
// A field placed early can stop fitting once later ones - or a cargo pad - crowd
// in around it, so the worlds are swept once everything is down and any
// offender is moved to ground it does fit on.
function settleCinderFields(){
 for(const {body} of CINDER_FIELDS)for(const d of deposits){
  if(d.region!==body||d.lava||fieldFits(d.n,d))continue;
  let n=null;
  for(const [gap,away,level] of [[3.2,7,CINDER_FIELD_LEVEL],[2.6,6.6,CINDER_FIELD_LEVEL*1.5],
                                 [2.2,6.2,CINDER_FIELD_LEVEL*2.2]]){
   const q=cinderFindSpot(body,gap,away,level);
   if(q&&fieldFits(q,d)){n=q;break}
  }
  if(n)relocateField(d,n,body);
  else console.warn('Cinder: '+names[d.type]+' on body '+body+' sits on ground it does not fit');
 }
}
function setupBodies(){
const owned=new Map([[ship,0],[assembler,0],[smelter,0],[player.g,0]]);deposits.forEach(d=>owned.set(d.g,d.region));regions.forEach((r,i)=>{if(r.pad)owned.set(r.pad,i)});discoveries.forEach(d=>owned.set(d.g,regionIndex(d.n)));caches.forEach(c=>owned.set(c.g,regionIndex(c.n)));
for(let o of [...scene.children]){if(o.isLight||worlds.some(w=>w.root===o))continue;if(owned.has(o)){worlds[owned.get(o)].details.add(o)}else{worlds[0].details.add(o);for(let i=1;i<6;i++)worlds[i].details.add(o.clone(true))}}
assemblers.push(assembler);for(let i=1;i<regions.length;i++){if(isStation(i))continue;let dock=assembler.clone(true),n=offsetNormal(regions[i].landing,3.6,0);dock.position.copy(ground(n,0,i));dock.quaternion.setFromUnitVectors(UP,n);worlds[i].details.add(dock);assemblers.push(dock);blockers.push({n,r:1,region:i})}
// Boulders were drawn but never collided with, so Sprocket walked through them.
// Give the ones big enough to read as solid a boundary that matches what you
// see, on the bodies the sweep above actually clones them onto. Anything under
// a third of Sprocket's height stays walkable, and anything standing where the player
// needs to get to - a
// deposit, the ship, a landing pad, a dock - is left alone.
for(const r of scatter){
 if(r.h<SPROCKET_HEIGHT*.35)continue;   // shin-high and up is solid; only gravel is not
 const n=normalAt(r.x,r.z);
 if(distance(n,base.n)<r.r+3)continue;
 if(deposits.some(d=>distance(n,d.n)<r.r+1.8))continue;
 if(regions.some(g=>distance(n,g.landing)<r.r+3||(g.spawn&&distance(n,g.spawn)<r.r+2.5)))continue;
 if(blockers.some(b=>b.n&&distance(n,b.n)<r.r+(b.r||0)+.4))continue;
 obstacles.push({n,r:r.r,bodies:[0,1,2,3]});
}
// Every planet carries the same canyons, and surface() raises a walkable causeway
// at each one's midpoint, so every planet needs the deck that goes with it. This
// used to stop at world 4, from when Vesper's three regions shared one sphere -
// which left Nyxara and Vantaris with a crossing made of thin air.
// The plank decks over the canyons are gone: surface() already raises a walkable
// causeway at each crossing, so the ground is there without the bridge on top.
// Pale stepping stones mark the crater approach and bridge without blocking movement.
const trail=[[-6,10],[-8,11],[-10,12],[-12,13],[-13,16],[-13,20],[-13,24]];
for(let j=1;j<trail.length;j++){let a=normalAt(...trail[j-1]),b=normalAt(...trail[j]),count=Math.ceil(distance(a,b)/.8);for(let k=0;k<count;k++){let n=a.clone().lerp(b,k/count).normalize();if(!terrainWalkable(n)||gatheringFields.some(d=>distance(d.n,n)<1.8))continue;let g=new THREE.Group();g.position.copy(ground(n,.06));g.quaternion.setFromUnitVectors(UP,n);worlds[0].details.add(g);cyl(.25,.32,.09,'#c9c3a2',g,0,0,0,6)}}
// Low amber posts distinguish the crossing's two entrances on a small screen.
// Entrance posts went with the decks - there is no bridge to signpost.
// Validate landing exits after terrain, fields and assembly blockers exist.
for(let [body,r] of regions.entries()){
  const clearExit=candidate=>{let direction=candidate.clone().projectOnPlane(r.landing);for(let d=body===0?2.2:1.3;d<=6;d+=.15)if(!canStand(stepNormal(r.landing,direction,d),body))return false;return true};
  if(clearExit(r.spawn))continue;
  let found=null;
  for(let i=0;i<24&&!found;i++){
    let a=i*Math.PI/12,candidate=offsetNormal(r.landing,Math.cos(a)*3.8,Math.sin(a)*3.8);
    let clear=clearExit(candidate);
    if(clear)found=candidate;
  }
  if(!found)throw Error('Landing needs a clear exit');r.spawn=found;
}
scene.add(sun.target);
scout=new THREE.Group();scene.add(scout);box(1.3,.5,2.1,'#d8e0ce',scout,0,.35,0);box(.9,.45,.8,'#77cbd5',scout,0,.72,.4);box(2.8,.12,.8,'#9fb7b4',scout,0,.25,-.25);for(let x of [-.9,.9]){let engine=cyl(.24,.3,.6,'#405c69',scout,x,.3,-.65);engine.rotation.x=Math.PI/2;let flame=mesh(new THREE.ConeGeometry(.2,.75,8),'#a6edee',scout);flame.material=mat('#a6edee',true);flame.rotation.x=-Math.PI/2;flame.position.set(x,.3,-1.2)}
}
function resize(){renderer.setSize(innerWidth,innerHeight);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix()}addEventListener('resize',resize);resize();makeAssembler();buildCinder();setupBodies();placeCargoPads();settleCinderFields();// Props were laid out against body 0's surface, so Avarra's copies re-ground
// onto its own terrain and anything caught in the canyon steps clear of it.
// --- Reinforced formations + the Reinforced Drill Tip ---------------------
// One oversized formation on each of Ferrix and Avarra. Ordinary drilling
// cannot touch them; the tip is MANUFACTURED in the Workshop once Prismara
// has been reached. Rewards are fixed constants, so a reload cannot reroll them.
const FORMATION_BODIES=[0,1,2];
const GIANT_HITS=6,GIANT_STRIKE=.85,GIANT_REGROW=1800;
const GIANT_FIRST=[[0,220],[1,140]];     // once per formation, per save
const GIANT_REPEAT=[[0,60],[1,35]];
const DRILLTIP={ingots:40,cost:[0,2000,0,1000,0,300,0],ms:5*60*1000};
let specialDrill=false,drillTipEndsAt=0,miningGiant=null,giantShake=0;
const formations=[];const giantShards=[];let drops=[];

const drillTipUnlocked=()=>visited.has(regions[2].name);          // reached Prismara
const drillTipRunning=()=>drillTipEndsAt>0&&Date.now()<drillTipEndsAt;
const drillTipReady=()=>!specialDrill&&!drillTipRunning()&&drillTipUnlocked();
const drillTipAfford=()=>reachableGood('ingots')>=DRILLTIP.ingots&&canPayGlobal(DRILLTIP.cost);
// Aetherite will not come out with an ordinary bit. Finding a seam is what puts
// the extraction rig in the workshop, so the tool is a goal the player earns on
// the spot rather than an entry sitting in a menu from the first minute.
// Costs are Iridium, Basalt and Halide - the three minerals Vesper already pays.
const AETHERTOOL={ingots:25,cost:[0,0,0,0,0,0,0,1500,1000,500],ms:5*60*1000},
 WATERTOOL={ingots:10,cost:[0,500,0,200,0,0,0]}   // Thermal Water Carrier;
let aetherTool=false,aetherToolEndsAt=0,aetherFound=false;
const aetherToolRunning=()=>aetherToolEndsAt>0&&Date.now()<aetherToolEndsAt;
const aetherToolReady=()=>!aetherTool&&!aetherToolRunning()&&aetherFound;
const aetherToolAfford=()=>reachableGood('ingots')>=AETHERTOOL.ingots&&canPayGlobal(AETHERTOOL.cost);
// The one question every Aetherite path asks: may this seam be worked yet?
const aetherBlocked=d=>!!d&&d.type===AETHERITE&&!aetherTool,
 lavaBlocked=d=>!!d&&!!d.lava&&d.lava.state!=='obsidian';
function startAetherTool(){
 if(!nearBase()||!aetherToolReady()||!aetherToolAfford())return;
 commitGoodPurchase(planGoodPurchase(activeRegion,'ingots',AETHERTOOL.ingots));   // deducted exactly once, here
 payGlobal(AETHERTOOL.cost,'Aetherite Extraction Tool');   // GLOBAL: equipment Sprocket carries
 aetherToolEndsAt=Date.now()+AETHERTOOL.ms;
 sound(420);toast('Manufacturing the Aetherite Extraction Tool \u00b7 five minutes');
 saveGame();updateUI();
}
function tickAetherTool(){
 if(aetherTool||aetherToolEndsAt===0||Date.now()<aetherToolEndsAt)return;
 aetherTool=true;aetherToolEndsAt=0;
 burst(ground(player.n,1.1),'#d8c2ff',20);sound(760,.4);
 toast('Aetherite Extraction Tool ready \u00b7 the seams on Nyxara can be worked');
 saveGame();updateUI();
}
function startDrillTip(){
 if(!nearBase()||!drillTipReady())return;
 if(!pledgeDone('drilltip',DRILLTIP.cost)){
  const moved=addToPledge('drilltip',DRILLTIP.cost,'Reinforced Drill Tip');
  if(!pledgeDone('drilltip',DRILLTIP.cost)){
   toast(moved>1e-8?'Delivered '+fmt(moved)+' \u00b7 still needs '+pledgeNote('drilltip',DRILLTIP.cost)
    :pledgeWhere('drilltip',DRILLTIP.cost));
   sound(moved>1e-8?520:220,.2);saveGame();updateUI();return;
  }
 }
 if(ingots<DRILLTIP.ingots){
  toast('Needs '+fmt(DRILLTIP.ingots-ingots)+' more aluminum ingots \u00b7 smelt them on Ferrix');
  sound(220,.2);updateUI();return;
 }
 commitGoodPurchase(planGoodPurchase(activeRegion,'ingots',DRILLTIP.ingots));    // deducted exactly once, here
 setPledge('drilltip',emptyPledge());   // GLOBAL: equipment Sprocket carries
 drillTipEndsAt=Date.now()+DRILLTIP.ms;
 sound(420);toast('Manufacturing the Reinforced Drill Tip \u00b7 five minutes');
 saveGame();updateUI();
}
function tickDrillTip(){
 if(specialDrill||drillTipEndsAt===0||Date.now()<drillTipEndsAt)return;
 specialDrill=true;drillTipEndsAt=0;
 if(player.bit){player.bit.material=mat('#b9a1f1',true);
  buildEffects.push({part:player.bit,remaining:1.8,total:1.8})}
 burst(ground(player.n,1.1),'#b9a1f1',20);
 sound(560);sound(760);
 toast('Reinforced Drill Tip installed \u00b7 reinforced formations can now be broken');
 telemetry.event('drill tip','installed',true);
 saveGame();updateUI();
}

function placeFormation(body){
 const base=regions[body].landing;
 for(let ring=9;ring<=16;ring+=1.2)
  for(let a=0;a<36;a++){
   const n=offsetNormal(base,Math.cos(a*Math.PI/18)*ring,Math.sin(a*Math.PI/18)*ring);
   if(!canStand(n,body))continue;
   if(deposits.some(d=>d.region===body&&distance(n,d.n)<5))continue;
   if(regions.some(r=>distance(n,r.landing)<7))continue;
   if(blockers.some(x=>x.n&&(x.field?x.field.region===body:x.region===undefined?body<CINDER_FIRST:x.region===body)&&distance(n,x.n)<x.r+3))continue;
   // clear of the canyons, their walls and the plank crossings over them
   if(canyons.some(c=>{const q=canyonCoords(n,c);
    return q.near&&Math.abs(q.u)<c.halfLength+5&&Math.abs(q.v)<8}))continue;
   return n;
  }
 return offsetNormal(base,11,0);
}
function buildFormation(body){
 const n=placeFormation(body),g=new THREE.Group();
 g.position.copy(ground(n));g.quaternion.setFromUnitVectors(UP,n);
 worlds[body].details.add(g);
 const hue=['#8d7f6a','#9b8b70','#7d7260','#a4937a'];
 const chunk=(sx,sy,sz,x,y,z,rot,c)=>{const m=mesh(new THREE.DodecahedronGeometry(1,0),c,g);
  m.scale.set(sx,sy,sz);m.position.set(x,y,z);m.rotation.set(rot[0],rot[1],rot[2]);return m};
 chunk(2.3,1.5,2.1,0,.7,0,[0,.4,0],hue[0]);
 chunk(1.5,2.2,1.4,-.9,2,.5,[.25,.9,-.12],hue[1]);
 chunk(1.3,2.6,1.2,.95,2.3,-.4,[-.2,.3,.16],hue[2]);
 chunk(1.1,1.3,1.0,.1,3.6,.6,[.4,1.5,.2],hue[3]);
 chunk(.8,1.0,.8,-1.4,1.1,-1.1,[.6,.2,.3],hue[0]);
 for(const [c,x,y,z,sc] of [['#e8c07a',-.4,1.7,1.25,.34],['#d8a46a',1.25,1.5,.6,.3],
   ['#e8c07a',.3,2.9,-1.0,.26],['#f0cf96',-1.1,2.4,-.2,.22]]){
  const v=mesh(new THREE.IcosahedronGeometry(1,0),c,g);v.scale.setScalar(sc);v.position.set(x,y,z);
 }
 const f={body,n,g,hp:GIANT_HITS,broken:false,readyAt:0,stashClaimed:false};
 blockers.push({n:n.clone(),r:2.5,region:body,formation:f});
 formations.push(f);return f;
}
function refreshFormations(){
 for(const f of formations){
  f.g.visible=!f.broken;
  const b=blockers.find(x=>x.formation===f);if(b)b.r=f.broken?0:2.5;
 }
}
function nearFormation(){
 if(flight)return null;
 for(const f of formations)
  if(f.body===activeRegion&&!f.broken&&distance(player.n,f.n)<3.8)return f;
 return null;
}
function dropMesh(d){
 const g=new THREE.Group();
 g.position.copy(ground(d.n,.25,d.body));g.quaternion.setFromUnitVectors(UP,d.n);
 worlds[d.body].details.add(g);
 const m=mesh(new THREE.IcosahedronGeometry(1,0),colors[d.type],g);
 m.scale.setScalar(.34+Math.min(.3,d.amount/260));m.position.y=.3;
 d.g=g;return g;
}
function spawnDrops(f,list){
 let k=0;
 for(const [type,total] of list){
  const pieces=Math.max(3,Math.min(6,Math.round(total/45)));
  for(let i=0;i<pieces;i++,k++){
   const a=k*2.399963,r=1.9+(k%3)*.75;
   const n=offsetNormal(f.n,Math.cos(a)*r,Math.sin(a)*r);
   const d={body:f.body,n:canStand(n,f.body)?n:f.n.clone(),type,amount:total/pieces};
   dropMesh(d);drops.push(d);
  }
 }
}
function breakFormation(f){
 f.broken=true;f.hp=GIANT_HITS;f.readyAt=Date.now()+GIANT_REGROW*1000;
 refreshFormations();
 for(let i=0;i<14;i++){
  const m=mesh(new THREE.DodecahedronGeometry(1,0),['#8d7f6a','#9b8b70','#a4937a'][i%3],worlds[f.body].details);
  m.scale.setScalar(.3+rand()*.5);m.position.copy(ground(f.n,1+rand()*2));
  giantShards.push({body:f.body,m,life:1.4,v:new THREE.Vector3((rand()-.5)*7,2+rand()*5,(rand()-.5)*7)
   .addScaledVector(f.n,3+rand()*3)});
 }
 burst(ground(f.n,1.6),'#e8c07a',22);sound(140);sound(90);
 const first=!f.stashClaimed;
 spawnDrops(f,first?GIANT_FIRST:GIANT_REPEAT);
 if(first){f.stashClaimed=true;toast('The formation splits open \u00b7 a rich seam spills out')}
 else toast('The formation breaks \u00b7 fragments scatter');
 telemetry.event('formation broken',first?'first':'repeat',true);
 saveGame();updateUI();
}
function tickGiant(dt){
 tickDrillTip();tickAetherTool();
 for(const f of formations)if(f.broken&&Date.now()>=f.readyAt){
  f.broken=false;f.hp=GIANT_HITS;refreshFormations();
  if(activeRegion===f.body)toast('The reinforced formation has reformed');
 }
 for(let i=giantShards.length-1;i>=0;i--){
  const s=giantShards[i];s.life-=dt;
  s.v.addScaledVector(player.n,-dt*11);
  s.m.position.addScaledVector(s.v,dt);
  s.m.rotation.x+=dt*5;s.m.rotation.y+=dt*4;
  s.m.scale.multiplyScalar(Math.max(.01,1-dt*.9));
  if(s.life<=0){worlds[s.body].details.remove(s.m);s.m.geometry.dispose();giantShards.splice(i,1)}
 }
 const at=nearFormation();
 if(giantShake>0&&miningGiant){giantShake=Math.max(0,giantShake-dt*2.6);
  miningGiant.g.position.copy(ground(miningGiant.n)).addScaledVector(
   new THREE.Vector3(Math.sin(time*55),0,Math.cos(time*47)),giantShake*.13);}
 if(miningGiant&&(miningGiant!==at||!specialDrill))miningGiant=null;
 if(miningGiant){
  const f=miningGiant;
  mineProgress+=dt;
  player.forward.copy(f.n).projectOnPlane(player.n).normalize();
  pose(player,dt);player.arm.rotation.x=Math.sin(time*40)*.3;player.bit.rotation.y+=dt*30;
  if(rand()<dt*16)burst(ground(f.n,1.4),'#b9a88c',2);
  if(mineProgress>=GIANT_STRIKE){
   mineProgress=0;f.hp--;giantShake=1;sound(170);
   if(f.hp<=0){miningGiant=null;breakFormation(f)}
   else{burst(ground(f.n,1.5),'#cbb894',6);saveGame()}
  }
 }
 if(drops.length){
  const room=()=>capacity-cargo.reduce((a,b)=>a+b,0);
  for(let i=drops.length-1;i>=0;i--){
   const d=drops[i];
   if(d.body!==activeRegion||distance(player.n,d.n)>1.5)continue;
   const space=room();if(space<=.001)continue;
   const take=Math.min(d.amount,space);
   cargo[d.type]+=take;recordGain('hand',names[d.type],take);
   d.amount-=take;
   if(d.amount<=.01){worlds[d.body].details.remove(d.g);drops.splice(i,1)}
   sound(660,.12);toast('+'+fmt(take)+' '+names[d.type]);saveGame();
  }
 }
}
for(const b of FORMATION_BODIES)buildFormation(b);
scene.traverse(o=>{if(o.material)for(let m of (Array.isArray(o.material)?o.material:[o.material]))lightMaterial(m)});
// Deep space behind the planet. Built after the lighting sweep so the stars stay
// unlit, and added once setupBodies has finished so the world sweep leaves it be.
function softTexture(size,falloff){
 const d=new Uint8Array(size*size*4),c=(size-1)/2;
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const r=Math.hypot(x-c,y-c)/c,a=r>=1?0:Math.pow(1-r,falloff);
  const i=(y*size+x)*4,v=Math.round(a*255);d[i]=d[i+1]=d[i+2]=v;d[i+3]=v;
 }
 const t=new THREE.DataTexture(d,size,size,THREE.RGBAFormat);t.needsUpdate=true;return t;
}
function makeSpace(){
 const R=520,sky=new THREE.Group();sky.renderOrder=-999;sky.name='starfield';
 const onSphere=(r)=>{const u=Math.random()*2-1,a=Math.random()*Math.PI*2,s=Math.sqrt(1-u*u);
  return [Math.cos(a)*s*r,u*r,Math.sin(a)*s*r]};
 // three size bands keeps it one material each, no custom shaders
 const tints=[[1,1,1],[.76,.85,1],[1,.93,.79],[.87,.81,1],[.8,1,.95]];
 for(const [count,px,dim] of [[3200,1.7,.8],[1100,2.7,.95],[300,4.2,1]]){
  const pos=new Float32Array(count*3),col=new Float32Array(count*3);
  for(let i=0;i<count;i++){
   const p=onSphere(R);pos[i*3]=p[0];pos[i*3+1]=p[1];pos[i*3+2]=p[2];
   const t=tints[(Math.random()*tints.length)|0],b=dim*(.6+Math.random()*.4);
   col[i*3]=t[0]*b;col[i*3+1]=t[1]*b;col[i*3+2]=t[2]*b;
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.BufferAttribute(col,3));
  const pm=new THREE.PointsMaterial({size:px,vertexColors:true,
   sizeAttenuation:false,transparent:false,depthWrite:false,depthTest:false,fog:false});
  pm.userData.sky=true;const pts=new THREE.Points(geo,pm);pts.renderOrder=-999;pts.frustumCulled=false;sky.add(pts);
 }
 // a handful of far-off galaxies and nebulae
 const glow=softTexture(64,2.2);
 const GOLD=Math.PI*(3-Math.sqrt(5));let gi=0;
 const palette=['#9c7ae8','#4fc4d8','#f0956e','#7fa0f0','#c77ab8','#6fe0b0',
  '#8f8fe8','#e8c07a','#7ad8c0','#d87a9c','#a0b8f0','#e0a0d8'];
 const N=30;
 for(let i=0;i<N;i++){
  const hex=palette[i%palette.length];
  const scale=90+((i*37)%170),flat=.4+((i*13)%40)/100,op=.3+((i*17)%28)/100;
  const sm=new THREE.SpriteMaterial({map:glow,color:hex,transparent:true,
   opacity:op,transparent:false,depthWrite:false,depthTest:false,fog:false,blending:THREE.AdditiveBlending});
  sm.userData.sky=true;const sp=new THREE.Sprite(sm);sp.renderOrder=-998;sp.frustumCulled=false;
  const y=1-(i/(N-1))*2,rr=Math.sqrt(Math.max(0,1-y*y)),th=GOLD*i;
  sp.position.set(Math.cos(th)*rr*R*.97,y*R*.97,Math.sin(th)*rr*R*.97);
  sp.scale.set(scale,scale*flat,1);sp.material.rotation=(i*2.4)%Math.PI;
  sky.add(sp);
 }
 return sky;
}
starfield=makeSpace();scene.add(starfield);
$('drop-light').onclick=dropVesperLight;$('torch-place').onclick=placeTorch;$('torch-buy').onclick=buyTorches;$('stoker-buy').onclick=buyStoker;$('refinery-buy').onclick=buildRefinery;$('refine-fuel').onclick=refineFuel;
// The storage panel is rebuilt as a block of HTML, so the shipping buttons are
// caught by one listener on the panel rather than bound to each row.
$('cargo-prompt').onclick=()=>{};
$('close-cargo').onclick=closeCargoPanel;
$('cargo-panel').addEventListener('click',e=>{
 const less=e.target.closest('.cargo-less'),more=e.target.closest('.cargo-more');
 if(less&&!less.disabled)return nudgeCargoWant(Number(less.dataset.type),-1);
 if(more&&!more.disabled)return nudgeCargoWant(Number(more.dataset.type),1);
 const b=e.target.closest('.ship-here');
 if(!b||b.disabled)return;
 orderCargo(Number(b.dataset.type));
});$('water-buy').onclick=buyWaterTool;buildStation();buildSalvage();loadGame();refreshFormations();for(const d of deposits)showOre(d);if(!telemetry.data)telemetry.init(null);if(!document.hidden)telemetry.begin();checkAffordability();$('loading')?.remove();updateUI();requestAnimationFrame(loop);

let joyOrigin=null;
function startFloatingJoy(e){if(joyId!==null||flight||basePanel)return;joyId=e.pointerId;joyOrigin={x:e.clientX,y:e.clientY};joy.dataset.active='true';joy.style.left=(e.clientX-55)+'px';joy.style.top=(e.clientY-55)+'px';joy.style.right='auto';joy.style.bottom='auto';renderer.domElement.setPointerCapture(e.pointerId);joystick(e)}
function endFloatingJoy(){joyId=null;joyOrigin=null;stick.set(0,0);vel.set(0,0);joy.dataset.active='false';$('knob').style.transform='none'}
addEventListener('blur',endFloatingJoy);renderer.domElement.addEventListener('lostpointercapture',e=>{if(e.pointerId===joyId)endFloatingJoy()});document.addEventListener('visibilitychange',()=>{if(document.hidden)endFloatingJoy()});

for(let id of ['packbar','pack','mobile-goal'])$('game').append($(id));
try{$('mobile-goal').open=localStorage.getItem('scrapfall-goal-folded')!=='1'}catch(e){$('mobile-goal').open=true}
$('mobile-goal').addEventListener('toggle',()=>{try{localStorage.setItem('scrapfall-goal-folded',$('mobile-goal').open?'0':'1')}catch(e){}});
$('order-toggle').onclick=e=>{e.stopPropagation();if(sheetMode==='order')closeSheet();else openSheet('order')};
$('mobile-objective').addEventListener('click',e=>{const chip=e.target.closest('[data-mineral]');
 if(chip){e.stopPropagation();e.preventDefault();openSheet('mineral',+chip.dataset.mineral);return}
 const b=e.target.closest('button[data-go]');if(!b)return;const b0=b;
 e.stopPropagation();e.preventDefault();const g=goalInfo,go=b.dataset.go;
 if(go==='give'&&g){const f=g.act||(g.kind==='drill'?upgradeDrill:g.kind==='module'?installModule:null);if(f)f();buildCache=null}
 else if(go==='act'){const b=buildById(b0.dataset.id);if(b)b.act();buildCache=null}
 else if(go==='top'){const id=b0.dataset.id;plans=[id,...plans.filter(p=>p!==id)];saveGame()}
 else if(go==='unplan')togglePlan(b0.dataset.id);
 else if(go==='builds')openSheet('builds');
 else if(go==='fly')showHudPanel('travel');
 else if(go==='ship')shipWhatsMissing();
 else if(go==='unqueue'){const n=cargoQueue.length;cargoQueue=[];if(n)toast('Queued runs cancelled \u00b7 nothing had left yet');saveGame()}
 updateUI()});
// Coordinate existing HUD flyouts without changing their contents or actions.
function closeHud(except){if(except!=='sheet'&&typeof sheetMode!=='undefined'&&sheetMode)closeSheet();if(except!=='settings')$('settings').open=false;if(except!=='cargo'){$('pack').classList.toggle('hud-open',false);$('cargo-toggle').setAttribute('aria-expanded','false')}if(except!=='bots'){basePanel=false;$('bots').hidden=true}if(!HUD_PANELS.includes(except))hudPanel='';}
$('cargo-toggle').onclick=()=>{let open=$('cargo-toggle').getAttribute('aria-expanded')!=='true';closeHud('cargo');$('pack').classList.toggle('hud-open',open);$('cargo-toggle').setAttribute('aria-expanded',String(open))};
$('settings').addEventListener('toggle',()=>{if($('settings').open)closeHud('settings')});$('mobile-goal').addEventListener('toggle',()=>{if($('mobile-goal').open)closeHud('goal')});
$('mobile-goal').addEventListener('click',e=>{if(e.target.closest('summary,button'))return;e.preventDefault();$('mobile-goal').open=!$('mobile-goal').open});
const previousBuildToggle=$('base-toggle').onclick;$('base-toggle').onclick=()=>{const wasOpen=hudPanel==='projects';closeHud('bots');if(wasOpen){hudPanel='';basePanel=false;mining=false;updateUI();return}previousBuildToggle()};
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#settings,#cargo-toggle,#pack,#bots,.hud-panel,.hud-nav,#mobile-goal,#sheet'))closeHud()});
