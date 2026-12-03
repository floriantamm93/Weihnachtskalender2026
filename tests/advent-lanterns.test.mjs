import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function calendarAt(iso) {
  let now = iso;
  let interval;
  const events = new Map();
  const lanterns = [...html.matchAll(/class="corner-lantern ([^"]+)" data-light-from="([^"]+)"[^>]*><img src="([^"]+)"/g)].map(([, classes, date, src]) => {
    const names = new Set(classes.split(' '));
    const image = {
      getAttribute: () => src,
      setAttribute: (_, value) => { src = value; }
    };
    return {
      dataset: {lightFrom:date},
      classList: {toggle(name, on) { on ? names.add(name) : names.delete(name); }},
      querySelector: () => image,
      lit: () => names.has('is-lit'),
      src: () => src
    };
  });
  assert.equal(lanterns.length, 4);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const nodes = new Map();
  const document = {
    visibilityState:'visible',
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, {addEventListener() {}});
      return nodes.get(id);
    },
    querySelectorAll: () => lanterns,
    addEventListener(name, callback) { events.set(name, callback); }
  };
  vm.runInNewContext(source, {
    document, Date:Clock, Intl, URL, URLSearchParams,
    location:{href:'http://localhost/?vorschau=1', search:'?vorschau=1'},
    localStorage:{getItem:()=>null},
    setInterval(callback, delay) { assert.equal(delay,60000); interval=callback; }
  });
  return {
    lanterns,
    changeTime(iso) { now=iso; },
    tick() { interval(); },
    returnToTab() { events.get('visibilitychange')(); }
  };
}

function expectLights(calendar, expected) {
  assert.deepEqual(calendar.lanterns.map(x=>x.lit()),expected);
  assert.deepEqual(calendar.lanterns.map(x=>x.src()),expected.map(on=>'./assets/decor/lantern-'+(on?'lit':'unlit')+'.png'));
}

test('Advent lanterns switch cumulatively at Berlin midnight, including in preview mode', () => {
  const dates = [
    ['2026-11-28T22:59:59Z',[false,false,false,false]],
    ['2026-11-28T23:00:00Z',[true,false,false,false]],
    ['2026-12-05T22:59:59Z',[true,false,false,false]],
    ['2026-12-05T23:00:00Z',[true,true,false,false]],
    ['2026-12-12T22:59:59Z',[true,true,false,false]],
    ['2026-12-12T23:00:00Z',[true,true,true,false]],
    ['2026-12-19T22:59:59Z',[true,true,true,false]],
    ['2026-12-19T23:00:00Z',[true,true,true,true]],
    ['2026-12-24T12:00:00Z',[true,true,true,true]]
  ];
  for (const [iso, lights] of dates) expectLights(calendarAt(iso),lights);
});

test('An open page updates its lanterns on the timer and after a sleeping tab returns', () => {
  const calendar=calendarAt('2026-12-05T22:59:59Z');
  calendar.changeTime('2026-12-05T23:00:00Z');
  calendar.tick();
  expectLights(calendar,[true,true,false,false]);
  calendar.changeTime('2026-12-19T23:00:00Z');
  calendar.returnToTab();
  expectLights(calendar,[true,true,true,true]);
});
