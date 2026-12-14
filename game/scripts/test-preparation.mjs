// Run against the isolated local Worker on port 8788. Node 21 needs --experimental-websocket.
import assert from 'node:assert/strict';
const base='http://127.0.0.1:8788';
async function post(path, body) { const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}); assert.equal(r.status,200,await r.clone().text()); return r.json(); }
function connect(id, token) {
 const ws=new WebSocket(`${base.replace('http','ws')}/api/games/${id}/ws?seat=${token}`);const messages=[];const listeners=[];
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);messages.push(m);for(const f of [...listeners])f(m);});
 const wait=(test)=>new Promise((resolve,reject)=>{const existing=messages.find(test);if(existing)return resolve(existing);const t=setTimeout(()=>reject(Error('Timed out waiting for '+test.toString())),5000);const f=m=>{if(test(m)){clearTimeout(t);listeners.splice(listeners.indexOf(f),1);resolve(m);}};listeners.push(f);});
 return {ws,messages,wait,send:m=>ws.send(JSON.stringify(m)),clear:()=>messages.splice(0)};
}
const cancelled=await post('/api/games',{name:'Cancellation test',deckName:'Dwarves',deckKey:'kmvuixtqu'});
await post(`/api/games/${cancelled.id}/cancel`,{});
const listing=await (await fetch(base+'/api/lobby')).json();
assert(!listing.games.some(g=>g.id===cancelled.id));
for (const path of ['join','seat']) {
 const r=await fetch(`${base}/api/games/${cancelled.id}/${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({seat:0,name:'Test',deckKey:'kmvuixtqu'})});
 assert.equal(r.status,404);
}
const a=await post('/api/games',{name:'Preparation test A',deckName:'Dwarves',deckKey:'kmvuixtqu',sideboard:true}); // a rematch's sideboarding table (first games start at once)
const x=connect(a.id,a.seat);const first=await x.wait(m=>m.t==='waiting');assert.equal(first.deck.length,40);assert.equal(first.pool.length,45);assert.equal(first.players[1],null);
assert.equal((await fetch(`${base}/api/games/${a.id}/cancel`,{method:'POST'})).status,409);
const b=await post(`/api/games/${a.id}/join`,{name:'Preparation test B',deckName:'Goblins',deckKey:'d1-tim'});
const y=connect(a.id,b.seat);const second=await y.wait(m=>m.t==='waiting');assert.equal(second.players[0].ready,false);assert(!('deck' in second.players[0]));assert(!y.messages.some(m=>m.t==='state'));
x.send({t:'deck',deck:[],ready:true});await x.wait(m=>m.t==='error'&&m.msg.includes('250')); // any size from 1 is allowed (a warning only)
x.send({t:'deck',deck:Array(40).fill(first.deck[0]),ready:true});await x.wait(m=>m.t==='error'&&m.msg.includes('pool'));
x.clear();x.send({t:'deck',deck:first.deck,ready:true});await x.wait(m=>m.t==='waiting'&&m.players[0].ready);assert(!x.messages.some(m=>m.t==='state'));x.ws.close();
const z=connect(a.id,a.seat);await z.wait(m=>m.t==='waiting'&&m.players[0].ready);z.clear();z.send({t:'deck',deck:[],ready:false});await z.wait(m=>m.t==='waiting'&&!m.players[0].ready);
y.clear();y.send({t:'deck',deck:second.deck,ready:true});await y.wait(m=>m.t==='waiting'&&m.players[1].ready);assert(!y.messages.some(m=>m.t==='state'));
z.send({t:'deck',deck:first.deck,ready:true});const state=await z.wait(m=>m.t==='state');await y.wait(m=>m.t==='state');assert.equal(state.state.players[0].library.length+state.state.players[0].hand.length,40);
assert.equal((await fetch(`${base}/api/games/${a.id}/cancel`,{method:'POST'})).status,409);
z.clear();z.send({t:'deck',deck:first.deck,ready:false});await z.wait(m=>m.t==='error'&&m.msg.includes('already started'));
z.clear();y.clear();z.send({t:'cancelGame',request:'propose'});await y.wait(m=>m.t==='state'&&m.cancelBy===0);
z.send({t:'cancelGame',request:'accept'});z.send({t:'cancelGame',request:'withdraw'});await z.wait(m=>m.t==='state'&&m.cancelBy===null);assert(!z.messages.some(m=>m.t==='cancelled'));
z.clear();y.clear();z.send({t:'cancelGame',request:'propose'});await y.wait(m=>m.t==='state'&&m.cancelBy===0);y.send({t:'cancelGame',request:'decline'});await z.wait(m=>m.t==='state'&&m.cancelBy===null);
z.clear();y.clear();z.send({t:'cancelGame',request:'propose'});await y.wait(m=>m.t==='state'&&m.cancelBy===0);y.send({t:'cancelGame',request:'accept'});await z.wait(m=>m.t==='cancelled');await y.wait(m=>m.t==='cancelled');
const afterCancel=await (await fetch(base+'/api/lobby')).json();assert(![...afterCancel.games,...afterCancel.past].some(g=>g.id===a.id));
z.ws.close();y.ws.close();console.log('PASS: mutual cancellation (accept/decline/withdraw, no self-approval, no result), dead-room cancellation, active-room protection, private pools, exact size/copy validation, both-ready start, edit/unready, reconnect, and post-start lock.');
