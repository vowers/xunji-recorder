import test from 'node:test';
import assert from 'node:assert/strict';
import {clipSeconds} from '../extension/local-gif.js';
test('GIF limit preserves short clips and caps long clips',()=>{
 assert.equal(clipSeconds(1750),1.75);assert.equal(clipSeconds(71000),60);assert.equal(clipSeconds(10000,3),3);
 for(const value of [0,-1,61,1.5])assert.throws(()=>clipSeconds(1000,value));
});
