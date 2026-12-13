'use strict';
const Service = require('webos-service');
const service = new Service(require('./package.json').name);
const { send, provider } = require('./network');
const { randomUUID } = require('node:crypto');

// Split large guide responses across bus replies. No tokens or responses on disk.
const pending = new Map();
function part(response, sender) {
  if (response.body.length > 64000) {
    const id = randomUUID();
    const remaining = response.body.slice(64000);
    pending.set(id, {sender, remaining});
    setTimeout(() => pending.delete(id), 20000).unref();
    return {...response, body:response.body.slice(0,64000), more:id};
  }
  return response;
}
function register(method, run) {
  service.register(method, async msg => {
    try {
      const result = await run(msg.payload, msg.sender);
      msg.respond({returnValue:true, ...part(result,msg.sender)});
    } catch (err) {
      // Avoid exposing headers, URLs (including signed routes) or response bodies.
      msg.respond({returnValue:false,errorCode:1,errorText:err.code === 'ETIMEDOUT' ?
        'Watched took too long to respond.' : 'Could not complete the Watched request.'});
    }
  });
}
register('request', send);
register('provider', provider);
register('next', ({id}, sender) => {
  const entry = pending.get(id);
  if (!entry || entry.sender !== sender) throw Error('Expired');
  pending.delete(id);
  return {body:entry.remaining};
});
