import { config } from './config.js';
import { sha256Hex } from './util.js';

async function rpc(method, params, signal) {
  const res = await fetch(config.solanaRpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${method} returned ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`Solana RPC ${method}: ${body.error.message}`);
  return body.result;
}

// The newest finalized block, so anyone can look it up on an explorer.
// The whole lookup gets one time budget; past it the Monkey draws locally.
export async function finalizedBlock(budgetMs = 8000) {
  const signal = AbortSignal.timeout(budgetMs);
  const slot = await rpc('getSlot', [{ commitment: 'finalized' }], signal);
  for (let s = slot; s > slot - 5 && !signal.aborted; s--) {
    try {
      const block = await rpc('getBlock', [s, {
        commitment: 'finalized',
        transactionDetails: 'none',
        rewards: false,
        maxSupportedTransactionVersion: 0,
      }], signal);
      if (block?.blockhash) return { slot: s, blockhash: block.blockhash, blockTime: block.blockTime ?? null };
    } catch {
      // Skipped slot or a slow answer: try the one before while time remains.
    }
  }
  throw new Error('no finalized block in time');
}

// The Monkey's lane: sha256 of the block hash as base58 text, first 8 hex digits as a number,
// modulo the field size, plus one.
export function monkeyLane(blockhash, fieldSize) {
  return (parseInt(sha256Hex(blockhash).slice(0, 8), 16) % fieldSize) + 1;
}
