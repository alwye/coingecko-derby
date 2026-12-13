// Serve the page with the state harness, for a look by hand.
// Usage: node tools/states/serve.mjs [--port 4580] [--state paddock]
// Then open http://127.0.0.1:4580/ and switch states with
//   curl -X POST -H 'content-type: application/json' -d '{"name":"photo"}' http://127.0.0.1:4580/__state
// GET /__states lists them.
import { parseArgs } from 'node:util';
import { createHarness, STATES } from './harness.mjs';

const { values } = parseArgs({ options: { port: { type: 'string', default: '4580' }, state: { type: 'string', default: 'idle' } } });
if (!STATES[values.state]) {
  process.stderr.write(`Unknown state ${values.state}. States: ${Object.keys(STATES).join(', ')}\n`);
  process.exit(1);
}
const h = createHarness();
h.server.listen(Number(values.port), '127.0.0.1', () => {
  const s = h.setState(values.state);
  process.stdout.write(`State harness on http://127.0.0.1:${values.port}/ (${s.name}: ${s.about})\n`);
});
const stop = () => h.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
