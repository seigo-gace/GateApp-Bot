import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {once} from "node:events";
import {pollApiRequest,installPollingTransport} from "../src/services/telegramPollingTransport.js";

test("polling transport preserves actual updates, offsets and normal no-drop webhook removal",async()=>{
 const calls:any[]=[];
 const server=http.createServer((req,res)=>{
  let b="";req.on("data",c=>b+=c);req.on("end",()=>{
   calls.push(JSON.parse(b));
   res.writeHead(200,{"content-type":"application/json"});
   res.end(JSON.stringify({ok:true,result:calls.length===1?true:[{update_id:101,message:{message_id:5}}]}));
  });
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const address=server.address();assert.ok(address&&typeof address==="object");
 const request:Parameters<typeof pollApiRequest>[4]=(_url,options,cb)=>http.request("http://127.0.0.1:"+address.port,options,cb);
 try{
  assert.equal(await pollApiRequest("LOCAL_TEST","deleteWebhook",{drop_pending_updates:false},undefined,request),true);
  const update=await pollApiRequest("LOCAL_TEST","getUpdates",{offset:0,timeout:0,allowed_updates:["message"]},undefined,request);
  assert.deepEqual(update,[{update_id:101,message:{message_id:5}}]);
  assert.deepEqual(calls,[{drop_pending_updates:false},{offset:0,timeout:0,allowed_updates:["message"]}]);
  await assert.rejects(pollApiRequest("LOCAL_TEST","getUpdates",{offset:-1},undefined,request),/DISCARD_FORBIDDEN/);
  await assert.rejects(pollApiRequest("LOCAL_TEST","deleteWebhook",{drop_pending_updates:true},undefined,request),/DISCARD_FORBIDDEN/);
  assert.equal(calls.length,2);
  const fake={callApi:async(method:string,payload:unknown)=>({method,payload})};
  installPollingTransport(fake as any,"LOCAL_TEST",request);
  assert.deepEqual(await fake.callApi("sendMessage",{text:"test"}),{method:"sendMessage",payload:{text:"test"}});
  const controller=new AbortController();controller.abort();
  await assert.rejects(pollApiRequest("LOCAL_TEST","getUpdates",{offset:0},controller.signal,request),{name:"AbortError"});
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test("poll transport reports a failed receive and recovers without changing offset",async()=>{
 let requests=0;
 const seen:unknown[]=[];
 const server=http.createServer((req,res)=>{
  let b="";req.on("data",c=>b+=c);req.on("end",()=>{
   seen.push(JSON.parse(b));requests++;
   if(requests===1){res.destroy();return;}
   res.end(JSON.stringify({ok:true,result:[]}));
  });
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const address=server.address();assert.ok(address&&typeof address==="object");
 const request:Parameters<typeof pollApiRequest>[4]=(_url,options,cb)=>http.request("http://127.0.0.1:"+address.port,options,cb);
 const fake={callApi:async(_m:string,_p:unknown)=>[]};
 let ready=0;
 const status=installPollingTransport(fake as any,"LOCAL_TEST",request,()=>{ready++;});
 try{
  await assert.rejects(fake.callApi("getUpdates",{offset:42}),{name:"FetchError"});
  assert.equal(status().consecutiveFailures,1);
  await fake.callApi("getUpdates",{offset:42});
  assert.equal(status().consecutiveFailures,0);assert.equal(ready,1);
  assert.deepEqual(seen,[{offset:42},{offset:42}]);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test("first receive shortens only initial idle poll and preserves updates",async()=>{
 const seen:any[]=[];
 const server=http.createServer((req,res)=>{
  let b="";req.on("data",c=>b+=c);req.on("end",()=>{
   seen.push(JSON.parse(b));res.end(JSON.stringify({ok:true,result:[{update_id:77}]}));
  });
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const address=server.address();assert.ok(address&&typeof address==="object");
 const request:Parameters<typeof pollApiRequest>[4]=(_url,options,cb)=>http.request("http://127.0.0.1:"+address.port,options,cb);
 const fake={callApi:async(_m:string,_p:unknown)=>[]};
 let ready=0;installPollingTransport(fake as any,"LOCAL_TEST",request,()=>{ready++;});
 try{
  const first={offset:42,timeout:50,allowed_updates:["message"]};
  assert.deepEqual(await fake.callApi("getUpdates",first),[{update_id:77}]);
  assert.equal(first.timeout,50);
  assert.deepEqual(await fake.callApi("getUpdates",{...first,offset:78}),[{update_id:77}]);
  assert.deepEqual(seen,[{...first,timeout:5},{...first,offset:78}]);
  assert.equal(ready,1);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test("malformed update batches are refused before dispatch and recover at the same offset",async()=>{
 const invalid:unknown[]=[
  [null], [{}], [{update_id:"42"}], [{update_id:0}], [{update_id:42.5}],
  [{update_id:Number.MAX_SAFE_INTEGER}], [{update_id:43},{update_id:43}],
  [{update_id:44},{update_id:43}]
 ];
 const seen:unknown[]=[];
 const valid=[{update_id:42,message:{message_id:1}},{update_id:45,message:{message_id:2}}];
 const server=http.createServer((req,res)=>{
  let b="";req.on("data",c=>b+=c);req.on("end",()=>{
   seen.push(JSON.parse(b));
   res.end(JSON.stringify({ok:true,result:invalid.length?invalid.shift():valid}));
  });
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const address=server.address();assert.ok(address&&typeof address==="object");
 const request:Parameters<typeof pollApiRequest>[4]=(_url,options,cb)=>http.request("http://127.0.0.1:"+address.port,options,cb);
 const fake={callApi:async(_m:string,_p:unknown)=>[]};let ready=0;
 const status=installPollingTransport(fake as any,"LOCAL_TEST",request,()=>{ready++;});
 try{
  const payload={offset:42,timeout:0,allowed_updates:["message"]};
  for(let i=1;i<=8;i++){
   await assert.rejects(fake.callApi("getUpdates",payload),{name:"FetchError"});
   assert.equal(status().consecutiveFailures,i);assert.equal(ready,0);
  }
  assert.deepEqual(await fake.callApi("getUpdates",payload),valid);
  assert.equal(status().consecutiveFailures,0);assert.equal(ready,1);
  assert.deepEqual(seen,Array.from({length:9},()=>payload));
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
