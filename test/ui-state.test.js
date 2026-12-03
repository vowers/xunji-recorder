import test from 'node:test';
import assert from 'node:assert/strict';
import {controls} from '../extension/popup-state.js';
const shown=state=>Object.entries(controls(state)).filter(([,shown])=>shown).map(([id])=>id);
test('toolbar only shows actions relevant to the current recording mode',()=>{
 assert.deepEqual(shown(undefined),['start']);
 assert.deepEqual(shown('stopped'),['start']);
 assert.deepEqual(shown('recording'),['capture','pause','stop']);
 assert.deepEqual(shown('paused'),['resume','stop']);
});
