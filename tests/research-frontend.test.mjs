import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {scenario} from '../lib/scenario.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const record={id:'18657',year:2003,make:'Honda',model:'Accord',fuelType1:'Regular Gasoline',comb08:22,city08:19,highway08:27,displ:3,cylinders:6};

// Execute the actual workspace handlers with a small DOM adapter. Network timing
// is controlled so stale completions are deterministic; browser QA covers layout.
function workspace(overrides={}){
 const elements=new Map(),events=new Map();let printCalls=0;
 class Element {
  constructor(){this.value='';this.disabled=false;this.hidden=false;this.children=[];this.innerHTML='';this.textContent='';this.firstChild={textContent:''};this.listeners=new Map();this.classes=new Set();this.classList={toggle(){},add:k=>this.classes.add(k),remove:k=>this.classes.delete(k),contains:k=>this.classes.has(k)};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=[...nodes];this.innerHTML='';this.textContent='';}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,[]);this.listeners.get(type).push(fn);}
  dispatch(type){const event={target:this};this['on'+type]?.(event);for(const fn of this.listeners.get(type)||[])fn(event);this.form?.dispatch(type);}
  querySelector(selector){if(selector==='h2')return {textContent:this.heading};return this.button;}
  focus(){this.focused=true;}
 }
 const get=s=>{if(!elements.has(s))elements.set(s,new Element());return elements.get(s);};
 const sections=['catalog','compare','communications','costs','coverage','developers'].map(id=>Object.assign(get('#'+id),{id,heading:id}));
 const document={
  querySelector:s=>s==='main>section:not([hidden])'?sections.find(s=>!s.hidden):get(s),
  querySelectorAll:s=>s==='main>section'?sections:[],
  createElement:()=>new Element()
 };
 const costForm=get('#cost-form'),catalogForm=get('#catalog-form');
 costForm.button=get('#cost-submit');catalogForm.button=get('#catalog-submit');
 elements.set('#catalog-form button[type=submit]',catalogForm.button);
 elements.set('#cost-form button:not([type])',costForm.button);
 costForm.fields={};
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const costHtml=html.split('<form id="cost-form">')[1].split('</form>')[0];
 for(const input of costHtml.matchAll(/<input\b[^>]*>/g)){
  const name=input[0].match(/name="([^"]+)"/)[1],value=input[0].match(/value="([^"]*)"/)[1];
  const field=get('#cost-form [name='+name+']');field.value=value;field.form=costForm;costForm.fields[name]=field;
 }
 const energy=get('#cost-form [name=energy_type]');energy.value='gas';energy.form=costForm;costForm.fields.energy_type=energy;
 const location={origin:'http://fixture.invalid',hash:'#costs',search:''};
 const api={catalog:async()=>({data:[]}),scenario:async input=>scenario(input),...overrides};
 const context={document,location,Intl,URL,URLSearchParams,Date,console,setTimeout,Blob,
  VinClient:class{constructor(){return api;}},
  FormData:class{constructor(form){this.form=form;}*[Symbol.iterator](){for(const [name,field] of Object.entries(this.form.fields))yield [name,field.value];}},
  addEventListener:(name,fn)=>events.set(name,fn),window:{print(){printCalls++;},...overrides.__window}
 };
 vm.createContext(context);
 vm.runInContext(readFileSync(new URL('../public/research/research.js',import.meta.url),'utf8').replace(/^import .*\n/,''),context);
 return {get,api,location,sections,printCalls:()=>printCalls,beforePrint:()=>events.get('beforeprint')(),
  searchEvidence:query=>vm.runInContext('bulletins('+JSON.stringify(query)+')',context),
  submitCost:()=>costForm.onsubmit({target:costForm,preventDefault(){},submitter:costForm.button}),
  submitCatalog:()=>catalogForm.onsubmit({target:catalogForm,preventDefault(){},submitter:catalogForm.button}),
  selectCatalog:()=>{for(const [id,value] of Object.entries({year:'2003',make:'Honda',model:'Accord',variant:'18657'}))get('#'+id).value=value;}
 };
}

test('editing assumptions clears the previous calculation and blocks toolbar printing until recalculated',async()=>{
 const w=workspace();await w.submitCost();assert.match(w.get('#cost-result').innerHTML,/396\.02/);
 const apr=w.get('#cost-form [name=apr]');apr.value='0';apr.dispatch('input');
 assert.equal(w.get('#cost-result').innerHTML,'');assert.equal(w.get('#cost-result').children.length,0);
 assert.match(w.get('#cost-status').textContent,/recalculat/i);
 w.get('#print-view').onclick();assert.equal(w.printCalls(),0);
 await w.submitCost();assert.match(w.get('#cost-result').innerHTML,/333\.33/);
 assert.match(w.get('#cost-result').innerHTML,/id="cost-print-assumptions"/);
 assert.match(w.get('#cost-result').innerHTML,/<th scope="row">APR<\/th><td>0%<\/td>/);
 w.get('#print-view').onclick();assert.equal(w.printCalls(),1);
});

test('changing comparison VINs blocks printing and discards an older response',async()=>{
 const pending=[];
 const w=workspace({compare:()=>{const d=deferred();pending.push(d);return d.promise;}});
 for(const s of w.sections)s.hidden=s.id!=='compare';
 const input=w.get('#vins'),button=w.get('#compare-form button');
 const submit=()=>w.get('#compare-form').onsubmit({preventDefault(){},submitter:button});
 input.value='1N4AL3APXFN868842 4T1BF1FK0CU123456';
 const first=submit();input.value='1N4AL3APXFN868842 5XXGR4A60FG353263';input.dispatch('input');
 w.get('#print-view').onclick();assert.equal(w.printCalls(),0);
 const second=submit();
 const response=model=>({note:'Scope retained',results:[{report:{vehicle:{model}}},{report:{vehicle:{model}}}]});
 pending[1].resolve(response('Current vehicle'));await second;
 pending[0].resolve(response('Stale vehicle'));await first;
 assert.match(w.get('#compare-result').innerHTML,/Current vehicle/);assert.doesNotMatch(w.get('#compare-result').innerHTML,/Stale vehicle/);
 w.get('#print-view').onclick();assert.equal(w.printCalls(),1);
 input.value+=' changed';w.beforePrint();assert.equal(w.get('#compare-result').innerHTML,'');
});

test('comparison: a range of EPA configurations is shown as a range; the transmission assumption or the owner\'s choice is marked',async()=>{
 // public/owner-details.js with this browser's stored choice (signed out): manual for the first VIN
 const store=new Map([['vin-owner-details',JSON.stringify({'3N1CN7AP0GL800001':{transmission:'manual'}})]]);
 const win={localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}}};
 vm.runInContext(readFileSync(new URL('../public/owner-details.js',import.meta.url),'utf8'),vm.createContext({window:win}));
 const choice=(vin,auto,manual)=>({vin,vehicle:{model:'Fixture'},fuel_economy:{...auto,summary:'Assuming an automatic transmission (the VIN does not say): x',match_basis:[],assumed:{transmission:'automatic'},
  transmission_choice:{chosen:'automatic',basis:'assumed',label:'Assuming an automatic transmission (the VIN does not say)',options:['automatic','manual']},alternatives:[{for_transmission:'manual',...manual,summary:'y',match_basis:[]}]}});
 const reports=[choice('3N1CN7AP0GL800001',{available:true,match:'exact',combined_mpg:34},{available:true,match:'exact',combined_mpg:30}),
  choice('3N1CN7AP0GL800002',{available:false,match:'multiple_configurations',mpg_range:{unit:'mpg',combined:{min:31,max:33}}},{available:true,match:'exact',combined_mpg:29}),
  {vin:'1HGCM82633A004352',vehicle:{model:'Plain'},fuel_economy:{available:false,match:'multiple_configurations',mpg_range:{unit:'mpg',combined:{min:22,max:25}}}}];
 const w=workspace({compare:async()=>({note:'n',results:reports.map(report=>({vin:report.vin,report}))}),__window:{print(){},OwnerDetails:win.OwnerDetails}});
 for(const s of w.sections)s.hidden=s.id!=='compare';
 w.get('#vins').value=reports.map(r=>r.vin).join(' ');
 await w.get('#compare-form').onsubmit({preventDefault(){},submitter:w.get('#compare-form button')});
 const row=w.get('#compare-result').innerHTML.split('</tr>').find(r=>/Combined MPG/.test(r));
 assert.match(row,/30 MPG \(manual, as you said\)/);
 assert.match(row,/31-33 MPG \(range of EPA configurations\) \(automatic assumed; the VIN does not say\)/);
 assert.match(row,/22-25 MPG \(range of EPA configurations\)<\/td>/);
});

test('the comparison says a zero with campaigns set aside is this version\'s only (review round 6)',async()=>{
 // JN1CV6APXBM502056 (a dealer listing): 2011 Infiniti G37 sedan, 0 counted, 11V538000 set aside (it names the G37 Coupe only)
 const reports=[{vin:'JN1CV6APXBM502056',vehicle:{year:2011,make:'INFINITI',model:'G37'},recalls:{available:true,count:0,recalls:[],set_aside:{count:1,recalls:[]}}},
  {vin:'1HGCM82633A004352',vehicle:{year:2003,make:'HONDA',model:'Accord'},recalls:{available:true,count:0,recalls:[]}}];
 const w=workspace({compare:async()=>({note:'n',results:reports.map(report=>({vin:report.vin,report}))}),__window:{print(){}}});
 for(const s of w.sections)s.hidden=s.id!=='compare';
 w.get('#vins').value=reports.map(r=>r.vin).join(' ');
 await w.get('#compare-form').onsubmit({preventDefault(){},submitter:w.get('#compare-form button')});
 const row=w.get('#compare-result').innerHTML.split('</tr>').find(r=>/Model-year recall campaigns/.test(r));
 assert.match(row,/0 for this version \(1 for other versions, not counted\)/);
 assert.match(row,/<td>0<\/td>/);
});

for(const evidence of ['communications','investigations'])test('a late '+evidence+' response cannot replace a newer evidence search',async()=>{
 const a=deferred(),b=deferred();let calls=0;
 const next=()=>++calls===1?a.promise:b.promise;
 const w=workspace({communications:next,investigations:next});
 const first=w.searchEvidence({year:2003,make:'Honda',model:'Accord',evidence});
 w.get('#bulletin-form').dispatch('input');
 const second=w.searchEvidence({year:2015,make:'Nissan',model:'Altima',evidence:'communications'});
 const result=note=>({data:[],total:0,offset:0,next_offset:null,archives:[],note,source:{url:'https://www.nhtsa.gov',downloaded_at:'2026-10-25'}});
 b.resolve(result('Current evidence'));await second;
 a.resolve(result('Stale evidence'));await first;
 assert.match(w.get('#bulletin-result').innerHTML,/Current evidence/);assert.doesNotMatch(w.get('#bulletin-result').innerHTML,/Stale evidence/);
});

test('native beforeprint detects unannounced edits and removes a stale calculation',async()=>{
 const w=workspace();await w.submitCost();w.get('#cost-form [name=apr]').value='0';
 w.beforePrint();assert.equal(w.get('#cost-result').innerHTML,'');
 assert.match(w.get('#print-meta').textContent,/no current calculation/i);
});

test('editing energy type retains label changes while invalidating the result',async()=>{
 const w=workspace();await w.submitCost();const energy=w.get('#cost-form [name=energy_type]');energy.value='electric';energy.dispatch('change');
 assert.match(w.get('#efficiency-label').firstChild.textContent,/kWh/);assert.equal(w.get('#cost-result').innerHTML,'');
});

test('successful recalculation removes stale energy guidance and retains source data',async()=>{
 const w=workspace();const energy=w.get('#cost-form [name=energy_type]');
 energy.value='electric';energy.dispatch('change');
 assert.match(w.get('#price-status').textContent,/Energy type changed/);
 await w.submitCost();assert.equal(w.get('#price-status').textContent,'');
 const source=w.get('#price-status');source.textContent='EPA price assumptions, retrieved today';
 await w.submitCost();assert.equal(source.textContent,'EPA price assumptions, retrieved today');
});

test('a late cost response cannot replace a newer calculation or unlock its active request',async()=>{
 const pending=[];const w=workspace({scenario:input=>{const d=deferred();pending.push({...d,input});return d.promise;}});
 const first=w.submitCost();w.get('#cost-form [name=apr]').value='0';w.get('#cost-form [name=apr]').dispatch('input');
 const second=w.submitCost();pending[0].resolve(scenario(pending[0].input));await first;
 assert.equal(w.get('#cost-submit').disabled,true);assert.equal(w.get('#cost-result').innerHTML,'');
 pending[1].resolve(scenario(pending[1].input));await second;
 assert.match(w.get('#cost-result').innerHTML,/333\.33/);assert.equal(w.get('#cost-submit').disabled,false);
});

test('an older cost response arriving last cannot replace the completed current report',async()=>{
 const pending=[];const w=workspace({scenario:input=>{const d=deferred();pending.push({...d,input});return d.promise;}});
 const first=w.submitCost();w.get('#cost-form [name=apr]').value='0';w.get('#cost-form [name=apr]').dispatch('input');const second=w.submitCost();
 pending[1].resolve(scenario(pending[1].input));await second;pending[0].resolve(scenario(pending[0].input));await first;
 assert.match(w.get('#cost-result').innerHTML,/333\.33/);assert.doesNotMatch(w.get('#cost-result').innerHTML,/396\.02/);
 w.get('#print-view').onclick();assert.equal(w.printCalls(),1);
});

test('print assumptions preserve energy units and entered precision',async()=>{
 const w=workspace();w.get('#cost-form [name=energy_price]').value='4.123';await w.submitCost();
 assert.match(w.get('#cost-result').innerHTML,/\$4\.123 \/ gallon/);
 const energy=w.get('#cost-form [name=energy_type]');energy.value='electric';energy.dispatch('change');
 w.get('#cost-form [name=energy_price]').value='0.213';await w.submitCost();
 assert.match(w.get('#cost-result').innerHTML,/\$0\.213 \/ kWh/);assert.match(w.get('#cost-result').innerHTML,/30 kWh \/ 100 mi/);
});

for(const selector of ['#year','#make','#model','#variant'])test('changing '+selector+' prevents an old configuration response from rendering',async()=>{
 const d=deferred();const w=workspace({vehicle:()=>d.promise});w.selectCatalog();
 const request=w.submitCatalog();w.get(selector).value='changed';w.get(selector).onchange();
 d.resolve({data:record});await request;
 assert.equal(w.get('#catalog-result').innerHTML,'');assert.doesNotMatch(w.get('#catalog-status').textContent,/Loaded EPA/);
 assert.equal(w.get('#catalog-submit').disabled,false);
});

test('late catalog success and failure leave the newer request and its result intact',async()=>{
 const a=deferred(),b=deferred();let calls=0;
 const w=workspace({vehicle:()=>++calls===1?a.promise:b.promise});w.selectCatalog();
 const first=w.submitCatalog();w.get('#variant').value='18655';w.get('#variant').onchange();const second=w.submitCatalog();
 a.reject(new Error('old request failed'));await first;
 assert.equal(w.get('#catalog-submit').disabled,true);assert.doesNotMatch(w.get('#catalog-status').textContent,/old request failed/);
 b.resolve({data:{...record,id:'18655',displ:2.4,cylinders:4,comb08:25}});await second;
 assert.match(w.get('#catalog-result').innerHTML,/2\.4 L \/ 4 cylinders/);assert.match(w.get('#catalog-status').textContent,/18655/);
});

test('printing a different workspace section remains available without a cost calculation',()=>{
 const w=workspace();for(const s of w.sections)s.hidden=s.id!=='coverage';
 w.get('#print-view').onclick();assert.equal(w.printCalls(),1);assert.match(w.get('#print-meta').textContent,/coverage/);
});

test('comparison: a recall count that could not be checked in full is "N+", "one of these" is not a number, never a plain zero',async()=>{
 const vins=['1N4AL3APXFN868842','KM8K53AG0MU098173','5XXGR4A60FG353263','1HGCM82633A004352'];
 const recalls=[{available:true,count:4,incomplete:true},{available:true,count:0,incomplete:true},{available:true,count:null,candidates:[{nhtsa_model:'A',count:2}]},{available:true,count:3}];
 const w=workspace({compare:async()=>({note:'Fixture scope.',results:vins.map((vin,i)=>({report:{vehicle:{make:'Nissan'},recalls:recalls[i],recall_status:{vin,available:false,maker:null,nhtsa_lookup_url:'https://www.nhtsa.gov/recalls?vin='+vin,open_count:null,completed_count:null,recalls:[]}}}))})});
 for(const s of w.sections)s.hidden=s.id!=='compare';w.get('#vins').value=vins.join('\n');
 await w.get('#compare-form').onsubmit({preventDefault(){},submitter:{disabled:false}});
 assert.match(w.get('#compare-result').innerHTML,/<th scope="row">Model-year recall campaigns<\/th><td>4\+<\/td><td>Not fully checked<\/td><td>Depends on the version<\/td><td>3<\/td>/);
});

test('comparison: no VIN recall status, a "not checked" row and links to each maker and NHTSA; printable',async()=>{
 const vins=['1N4AL3APXFN868842','KM8K53AG0MU098173','5XXGR4A60FG353263','4T1BF1FK0CU123456'];
 const makers=[['Nissan','https://www.nissanusa.com/owners/recalls-vin.html',false],['Hyundai','https://autoservice.hyundaiusa.com/campaignhome?vin='+vins[1],true],[null,null,null],['Toyota','https://www.toyota.com/recall/',false]];
 const w=workspace({compare:async()=>({note:'Fixture scope.',results:vins.map((vin,i)=>({report:{vehicle:{make:['Nissan','Hyundai','Kia','Toyota'][i]},recall_status:{vin,available:false,reason:'manufacturer_link_only',maker:makers[i][0],manufacturer_lookup_url:makers[i][1],vin_prefilled:makers[i][2],nhtsa_lookup_url:'https://www.nhtsa.gov/recalls?vin='+vin,open_count:null,completed_count:null,recalls:[]}}}))})});
 for(const s of w.sections)s.hidden=s.id!=='compare';w.get('#vins').value=vins.join('\n');
 await w.get('#compare-form').onsubmit({preventDefault(){},submitter:{disabled:false}});
 const html=w.get('#compare-result').innerHTML;
 assert.match(html,/<th scope="row">This VIN’s recall repairs<\/th><td>Not checked by mcp\.vin: check with Nissan or NHTSA<\/td><td>Not checked by mcp\.vin: check with Hyundai or NHTSA<\/td><td>Not checked by mcp\.vin: check with NHTSA<\/td>/);
 assert.doesNotMatch(html,/Manufacturer-reported|open recalls|completed\/closed|interactive verification/);
 assert.match(html,/mcp\.vin does not check any VIN’s recall repairs/);
 assert.match(html,/<a href="https:\/\/www\.nissanusa\.com\/owners\/recalls-vin\.html" target="_blank" rel="noopener">Nissan’s recall page<\/a> \(enter the VIN there\)/);
 assert.match(html,/Hyundai’s recall page<\/a> · /);
 assert.equal((html.match(/>NHTSA<\/a>/g)||[]).length,4);
 w.get('#print-view').onclick();assert.equal(w.printCalls(),1);assert.match(w.get('#print-meta').textContent,/compare/);
});
