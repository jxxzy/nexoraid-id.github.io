import test from 'node:test';
import assert from 'node:assert/strict';
import {getLiveCatalog} from '../live-catalog.js';
import {MARKETPLACE_ORIGIN} from '../catalog.js';

test('live catalog uses the configured marketplace host and endpoint',async()=>{
 const baseline=[{id:'example',name:'Example',price:'Rp10.000',details:[]}];
 let requested;
 const result=await getLiveCatalog(baseline,{hostname:new URL(MARKETPLACE_ORIGIN).hostname},async url=>{
  requested=url;
  return Response.json({catalog_revision:1,services:[{id:'example',enabled:true,price:'Rp10.000'}]});
 });
 assert.equal(requested,MARKETPLACE_ORIGIN+'/api/catalog');
 assert.equal(result.live,true);
 let called=false;
 const other=await getLiveCatalog(baseline,{hostname:'untrusted.example'},async()=>{called=true;});
 assert.equal(called,false);
 assert.equal(other.live,false);
});
