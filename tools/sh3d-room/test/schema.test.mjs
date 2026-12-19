import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan } from '../layout.mjs';
import { parseSceneFromLink } from '../build.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const theme = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'prima-lab.json'), 'utf8'));
const toolsJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'sh3d-tools.json'), 'utf8'));
const toolMap = new Map(toolsJson.tools.map((t) => [t.name, t.inputSchema]));
const links = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'links.json'), 'utf8'));

function checkType(val, expected) {
  const types = Array.isArray(expected) ? expected : [expected];
  return types.some((t) => {
    if (t === 'null') return val === null;
    if (t === 'array') return Array.isArray(val);
    if (t === 'object') return val !== null && typeof val === 'object' && !Array.isArray(val);
    if (t === 'integer') return typeof val === 'number' && Number.isInteger(val);
    if (t === 'number') return typeof val === 'number' && Number.isFinite(val);
    return typeof val === t;
  });
}

const CASES = [
  { name: 'schema: 5x5x3 Flex 3 x6', key: '5x5x3-flex3-x6' },
  { name: 'schema: 8x6x3.5 PrimeX 13 x10', key: '8x6x3.5-primex13-x10' },
  { name: 'schema: 12x8x4 PrimeX 22 x16', key: '12x8x4-primex22-x16' },
  { name: 'schema: Rat 5x4x3 treadmill', key: 'rat-5x4x3-treadmill' }
];

for (const tc of CASES) {
  test(tc.name, () => {
    const entry = links[tc.key];
    const plan = buildPlan({ exportData: entry.exportData, theme, scene: parseSceneFromLink(entry.link), options: { forcePlates: 2 } });
    for (let bi = 0; bi < plan.batches.length; bi++) {
      const b = plan.batches[bi];
      assert.ok(b.commands.length <= 50, `Batch ${bi} has ${b.commands.length} commands`);
      for (let ci = 0; ci < b.commands.length; ci++) {
        const raw = b.commands[ci];
        const cmd = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('_')));
        const schema = toolMap.get(cmd.action);
        assert.ok(schema, `Unknown SH3D action "${cmd.action}" at batch ${bi}[${ci}]`);
        const props = schema.properties || {};
        const params = cmd.params || {};
        for (const req of schema.required || []) {
          assert.ok(Object.prototype.hasOwnProperty.call(params, req), `Missing required "${req}" for ${cmd.action} at batch ${bi}[${ci}]`);
        }
        for (const [k, v] of Object.entries(params)) {
          assert.ok(Object.prototype.hasOwnProperty.call(props, k), `Unexpected param "${k}" for ${cmd.action} at batch ${bi}[${ci}]`);
          if (props[k].type) {
            assert.ok(checkType(v, props[k].type), `Bad type for ${cmd.action}.${k} (${typeof v}) expected ${JSON.stringify(props[k].type)}`);
          }
          if (props[k].enum) {
            assert.ok(props[k].enum.includes(v), `Invalid enum value "${v}" for ${cmd.action}.${k}`);
          }
        }
      }
    }
  });
}
