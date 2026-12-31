import assert from 'node:assert/strict';
import {Comments} from '../src/comments.mjs';

const store = new Map();
const storage = {
  put: (key, value) => store.set(key, value),
  list: ({prefix}) => new Map([...store].filter(([key]) => key.startsWith(prefix))),
};
const comments = new Comments({storage}, {ADMIN:'local-test'});
const call = (path, body, admin = false) => comments.fetch(new Request('https://example.invalid/api/'+path, {
  method: body ? 'POST' : 'GET',
  headers: {'content-type':'application/json', ...(admin ? {'x-admin':'local-test'} : {})},
  body: JSON.stringify(body),
}));
const data = {area:'Example', email:'qa@example.invalid', notes:'Private test'};
for (const radiusMiles of [undefined, null, '1', 0, 0.099, 30.01]) {
  assert.equal((await call('requests', {...data, radiusMiles})).status, 400);
}
for (const radiusMiles of [0.1, 1.5, 30]) {
  const result = await call('requests', {...data, radiusMiles});
  assert.equal(result.status, 201);
  assert.deepEqual(Object.keys(await result.json()).sort(), ['id','ok']);
}
assert.equal((await call('requests')).status, 403);
assert.deepEqual(await (await call('comments')).json(), []);
const requests = await (await call('requests', undefined, true)).json();
assert.deepEqual(requests.map(r => r.radiusMiles).sort((a,b) => a-b), [0.1, 1.5, 30]);
console.log('Request limits, owner access and separation from comments passed.');
