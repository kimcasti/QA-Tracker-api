import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// Exercise installed Strapi transaction and query-builder code, with no database,
// driver, sockets, application bootstrap or dotenv. Only Knex's I/O is replaced.
test('installed Strapi implicitly transacts query execution and commits/rolls back without a transacting option',async()=>{
 const require=createRequire(__filename);
 const {Database}=require('@strapi/database');
 const createQueryBuilder=require(join(dirname(require.resolve('@strapi/database')),'query/query-builder.js'));
 for(const fail of [false,true]) {
  const events:string[]=[];
  const trx={commit:async()=>{events.push('commit');},rollback:async()=>{events.push('rollback');}};
  const database={connection:{transaction:async()=>{events.push('begin');return trx;}},transaction:Database.prototype.transaction};
  const qb=createQueryBuilder('test',{connection:{raw:()=>{throw Error('Unexpected SQL');}},metadata:{get:()=>({tableName:'test',attributes:{}})},dialect:{transformErrors:(error:any)=>{throw error;}}});
  qb.getKnexQuery=()=>({transacting:(actual:any)=>{assert.equal(actual,trx);events.push('implicit-trx');},then:(resolve:any)=>resolve(1)});
  const operation=database.transaction(async()=>{
   assert.equal(await qb.execute({mapResults:false}),1);
   await database.transaction(async()=>{assert.equal(await qb.execute({mapResults:false}),1);});
   if(fail)throw Error('rollback proof');
  });
  if(fail)await assert.rejects(operation,/rollback proof/);else await operation;
  assert.deepEqual(events,['begin','implicit-trx','implicit-trx',fail?'rollback':'commit']);
 }
});
