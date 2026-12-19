#!/usr/bin/env node
// Fetches Sweet Home 3D MCP `tools/list` and saves it to test/fixtures/sh3d-tools.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SH3D_MCP = process.env.SH3D_MCP_URL || 'http://127.0.0.1:9877/mcp';
const OUT = path.join(__dirname, 'test', 'fixtures', 'sh3d-tools.json');

function parseSseOrJson(text, contentType) {
  if (contentType && contentType.includes('text/event-stream')) {
    const line = text.split('\n').find((l) => l.startsWith('data: '));
    if (!line) throw new Error('No data line in SSE response');
    return JSON.parse(line.slice(6));
  }
  return JSON.parse(text);
}

async function main() {
  const initRes = await fetch(SH3D_MCP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fetch-sh3d-tools', version: '1.0' } }
    })
  });
  if (!initRes.ok) throw new Error(`SH3D MCP initialize HTTP ${initRes.status}`);
  const sessionId = initRes.headers.get('mcp-session-id') || '';

  const listRes = await fetch(SH3D_MCP, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  });
  if (!listRes.ok) throw new Error(`SH3D MCP tools/list HTTP ${listRes.status}`);
  const json = parseSseOrJson(await listRes.text(), listRes.headers.get('content-type'));
  if (json.error) throw new Error(json.error.message);

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(json.result, null, 2) + '\n');
  console.log(`saved ${json.result.tools?.length || 0} tools to ${OUT}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
