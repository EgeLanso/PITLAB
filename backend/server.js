'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function loadEnv(file=path.join(__dirname,'.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file,'utf8').split(/\r?\n/)) {
    const match=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if(match && process.env[match[1]]===undefined) process.env[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');
  }
}
loadEnv();
const PORT=Number(process.env.PORT||8787);
const API_KEY=process.env.GROQ_API_KEY||'';
const MODEL=process.env.GROQ_MODEL||'llama-3.3-70b-versatile';
const ORIGINS=(process.env.ALLOWED_ORIGINS||'http://localhost:5500,http://127.0.0.1:5500').split(',').map(x=>x.trim()).filter(Boolean);
const WINDOW_MS=60_000, MAX_REQUESTS=10, buckets=new Map();
const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"});res.end(JSON.stringify(data));};
function rateLimited(ip){const now=Date.now();let entry=buckets.get(ip);if(!entry||now-entry.start>WINDOW_MS){entry={start:now,count:0};buckets.set(ip,entry);}entry.count++;return entry.count>MAX_REQUESTS;}
function readBody(req){return new Promise((resolve,reject)=>{let body='',size=0;req.on('data',chunk=>{size+=chunk.length;if(size>12_000){reject(new Error('Request body too large'));req.destroy();return;}body+=chunk;});req.on('end',()=>{try{resolve(JSON.parse(body||'{}'));}catch{reject(new Error('Invalid JSON'));}});req.on('error',reject);});}
function validFuel(f){if(!f||typeof f!=='object')return false;const finite=(v)=>typeof v==='number'&&Number.isFinite(v);return finite(f.burn)&&f.burn>0&&finite(f.tank)&&f.tank>0&&Number.isInteger(f.plannedLaps)&&f.plannedLaps>0&&Number.isInteger(f.recommendedStops)&&f.recommendedStops>=0&&finite(f.totalFuel)&&f.totalFuel>0&&f.totalFuel<=1e7&&finite(f.avgStint)&&f.avgStint>0;}
const server=http.createServer(async(req,res)=>{
  const origin=req.headers.origin;
  if(origin&&ORIGINS.includes(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','POST, GET, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');}
  if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
  if(req.method==='GET'&&req.url==='/health')return send(res,200,{ok:true,service:'pitlab-api'});
  if(req.method!=='POST'||req.url!=='/api/strategy')return send(res,404,{error:'Not found'});
  if(origin&&!ORIGINS.includes(origin))return send(res,403,{error:'Origin not allowed'});
  const ip=(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').toString().split(',')[0].trim();
  if(rateLimited(ip))return send(res,429,{error:'Rate limit exceeded. Try again in a minute.'});
  if(!API_KEY)return send(res,503,{error:'Backend is missing GROQ_API_KEY environment variable.'});
  try{
    const body=await readBody(req);
    if(!validFuel(body.fuel))return send(res,400,{error:'Valid fuel calculator data is required.'});
    const question=typeof body.question==='string'?body.question.trim().slice(0,2000):'';
    const f=body.fuel;
    const prompt=[
      'You are a cautious motorsport race-strategy assistant. Answer in Turkish. Give practical, clearly qualified suggestions; never invent regulations or tire life. State assumptions and ask for missing constraints when important.',
      `Fuel plan: race mode=${f.mode}; estimated base laps=${f.baseLaps}; planned laps including safety=${f.plannedLaps}; burn=${f.burn} L/lap; tank=${f.tank} L; mandatory stops=${f.mandatoryStops}; calculated minimum recommended stops=${f.recommendedStops}; total fuel=${f.totalFuel} L; average fuel per stint=${f.avgStint} L; formation lap=${f.formationEnabled?'yes, '+f.formationFuel+' L':'no'}.`,
      'Analyze whether the calculated plan is plausible, explain stint distribution and reserve/risk considerations, and list the additional information needed for a more accurate plan. Remind the user to verify game/series rules and fuel limits.',
      question?`Additional user context/question: ${question}`:'No additional context supplied.'
    ].join('\n\n');
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),30_000);
    let upstream;
    try{upstream=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{'Authorization':`Bearer ${API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,messages:[{role:'system',content:'You are PITLAB, a cautious motorsport race-strategy assistant. Answer in Turkish. Give practical, clearly qualified suggestions; never invent regulations or tire life. State assumptions and ask for missing constraints when important.'},{role:'user',content:prompt}],max_tokens:900}),signal:controller.signal});}
    finally{clearTimeout(timeout);}
    const data=await upstream.json().catch(()=>({}));
    if(!upstream.ok){const msg=typeof data.error?.message==='string'?data.error.message:'Groq provider request failed';return send(res,502,{error:msg.slice(0,300)});}
    const answer=typeof data.choices?.[0]?.message?.content==='string'?data.choices[0].message.content:'';
    if(typeof answer!=='string'||!answer.trim())return send(res,502,{error:'Groq returned an empty response.'});
    return send(res,200,{answer:answer.trim()});
  }catch(error){const message=error.name==='AbortError'?'Groq request timed out.':error.message||'Unexpected backend error';return send(res,400,{error:message.slice(0,250)});}
});
server.listen(PORT,'0.0.0.0',()=>process.stdout.write(`PITLAB API listening on ${PORT}\n`));
