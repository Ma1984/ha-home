// The tile runs in a tiny stand-in for the browser: enough to build the model and the HTML of a tile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

globalThis.HTMLElement = class {
  attachShadow() { this.shadowRoot = { innerHTML: '', querySelector: () => ({ addEventListener() {} }), querySelectorAll: () => [] }; return this.shadowRoot; }
  get isConnected() { return true; }
  dispatchEvent(event) { (this.events ??= []).push(event); }
};
const elements = {};
globalThis.customElements = { get: (name) => elements[name], define: (name, cls) => { elements[name] = cls; } };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.window = globalThis;
globalThis.setInterval = () => 0;
console.info = () => {};
const source = readFileSync(new URL('../custom_components/domov/frontend/domov-tile.js', import.meta.url), 'utf8');
await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const SETTINGS = {
  sources: { temperatures_today: 'sensor.today' }, access: { users: ['user1'] },
  rooms: { bedroom: { name: 'Bedroom', temperature: 'sensor.t', humidity: 'sensor.h', temperature_status: 'sensor.status', mold_risk: 'sensor.mold', opening: { entity: 'binary_sensor.window', memory: 'bedroom' } } },
};
function tile(config, states, user = { is_admin: true, id: 'admin' }) {
  const all = Object.fromEntries(Object.entries(states).map(([id, s]) => {
    const [state, attributes = {}] = [].concat(s);
    return [id, { entity_id: id, state, attributes, last_changed: new Date().toISOString() }];
  }));
  const el = new elements['domov-tile']();
  el.setConfig(config);
  el.hass = { states: all, user, entities: {}, devices: {}, areas: {}, connection: { subscribeMessage: (send) => { send(SETTINGS); return Promise.resolve(); } } };
  el.refresh();
  return el;
}

test('placeholders, rounding and unknown values', () => {
  const m = tile({ entity: 'sensor.a', value: '{|1} W', label: 'Je {sensor.b.power|0}[ a {sensor.c|0} Kč]' }, { 'sensor.a': '12.345', 'sensor.b': ['x', { power: 7.6 }], 'sensor.c': 'unknown' }).model;
  assert.equal(m.value, '12,3 W');
  assert.equal(m.label, 'Je 8');
  assert.equal(tile({ entity: 'sensor.a', value: '{|0} W' }, { 'sensor.a': 'unavailable' }).model.value, '?');
});

test('states cannot inject HTML', () => {
  assert.equal(tile({ entity: 'sensor.a' }, { 'sensor.a': '<img src=x>' }).model.value, '&lt;img src=x&gt;');
});

test('colour rules: first match wins, default only with a known value', () => {
  const color = [{ above: 90, color: 'red' }, { entity: 'sensor.b', above: 50, color: 'orange' }, 'green'];
  const of = (a, b) => tile({ entity: 'sensor.a', color }, { 'sensor.a': a, 'sensor.b': b }).model.color;
  assert.equal(of('95', '60'), 'red');
  assert.equal(of('50', '60'), 'orange');
  assert.equal(of('50', '10'), 'green');
  assert.equal(of('unknown', '10'), 'grey');
  assert.equal(of('unknown', '60'), 'orange');
});

test('rooms come from the settings', () => {
  const states = { 'sensor.t': '19.84', 'sensor.h': '61.2', 'sensor.status': '-1', 'sensor.mold': 'Vysoká – vyvětrej', 'sensor.today': ['x', { bedroom: '18 – 21' }], 'binary_sensor.window': 'off' };
  const t = tile({ kind: 'room', room: 'bedroom', show: 'temperature' }, states).model;
  assert.deepEqual([t.value, t.unit, t.color, t.label], ['19,8', '°C', 'orange', 'Mírně chladno']);
  assert.equal(tile({ kind: 'room', show: ['temperature', 'humidity'], room: 'bedroom' }, states).model.label, 'Vyvětrej: vlhko');
  assert.equal(tile({ kind: 'room', show: ['temperature', 'humidity'], room: 'bedroom' }, { ...states, 'binary_sensor.window': 'on' }).model.label, 'Okno otevřené');
  assert.match(tile({ kind: 'room', show: ['temperature', 'humidity'], room: 'attic' }, states).model.label, /není v domov.yaml/);
});

test('locked buttons', () => {
  const config = { kind: 'button', entity: 'button.restart', lock: true, confirm: 'Opravdu?' };
  const press = (user) => {
    const el = tile(config, { 'button.restart': 'unknown' }, user);
    el.events = [];
    el.run(el.model.tap_action, el.model.restricted);
    return el.events[0];
  };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } };
  assert.equal(press({ is_admin: false, id: 'child' }).type, 'hass-notification');
  const allowed = press({ is_admin: false, id: 'user1' });
  assert.equal(allowed.type, 'hass-action');
  assert.equal(allowed.detail.config.tap_action.confirmation.text, 'Opravdu?');
});

test('an error in one tile does not break it', () => {
  console.warn = () => {};
  assert.equal(tile({ entity: 'sensor.a', value: '[[[ return nothing.here; ]]]' }, { 'sensor.a': '1' }).model.value, undefined);
  assert.throws(() => tile({ kind: 'nonsense' }, {}), /Neznámý druh/);
});

test('red always colours the whole tile, also when the tint has its own rule', () => {
  const el = tile({ entity: 'sensor.a', color: { error: 'red' }, tint: { state: 'busy' } }, { 'sensor.a': 'error' });
  assert.match(el.html, /background-color:color-mix\(in srgb, var\(--red-color\) 18%/);
});

test('a device is recognised by its entity', () => {
  const view = (config) => tile({ kind: 'device', ...config }, { 'binary_sensor.w': ['off', { device_class: 'moisture' }], 'binary_sensor.d': ['off', { device_class: 'window' }] });
  assert.equal(view({ entity: 'light.a' }).view, 'light');
  assert.equal(view({ entity: 'switch.a', timer: 'timer.a' }).view, 'timer_switch');
  assert.equal(view({ entity: 'input_boolean.a' }).view, 'mode');
  assert.equal(view({ entity: 'binary_sensor.w' }).model.value, 'Sucho');
  assert.equal(view({ entity: 'binary_sensor.d' }).model.value, 'Zavřené');
  assert.equal(view({ entity: 'sensor.a' }).view, 'tile');
});

test('a room says what it can show', () => {
  assert.throws(() => tile({ kind: 'room', room: 'bedroom', show: 'pressure' }, {}), /Možnosti: activity, temperature/);
  assert.throws(() => tile({ kind: 'room', room: 'bedroom', show: ['opening', 'temperature'] }, {}), /neumí ukázat/);
  assert.equal(tile({ kind: 'room', room: 'bedroom', show: ['humidity'] }, {}).view, 'humidity');
});

test('kinds from version 0.1 still work', () => {
  const now = (config) => { const el = tile(config, {}); return [el.config.kind, el.view]; };
  assert.deepEqual(now({ kind: 'climate', room: 'bedroom' }), ['room', 'climate']);
  assert.deepEqual(now({ kind: 'timer_switch', room: 'bedroom' }), ['room', 'timer_switch']);
  assert.deepEqual(now({ kind: 'service', entity: 'button.a' }), ['button', 'button']);
  assert.deepEqual(now({ kind: 'ink', colors: [] }), ['tile', 'levels']);
  assert.deepEqual(now({ kind: 'offline', entity: 'light.a' }), ['device', 'offline']);
});
