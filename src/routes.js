// What the API paths answer: the methods each takes, for the Allow header of a 405, and the
// headers of the event stream. src/server.js does the routing.
import { SECURITY } from './static.js';

// Any other path is one of the page's files (src/static.js), which answer GET and HEAD.
export const API_METHODS = {
  '/api/events': ['GET'],
  '/api/state': ['GET'],
  '/api/race': ['POST'],
  '/api/pick': ['POST'],
  '/api/races': ['GET'],
  '/api/stats': ['GET'],
  '/healthz': ['GET'],
};
// /api/races/<id> and /api/races/latest
export const RACE_PATH = '/api/races/';

// The Allow header for a 405 on this path.
export function allowFor(pathname) {
  const methods = API_METHODS[pathname] || (pathname.startsWith(RACE_PATH) ? ['GET'] : ['GET', 'HEAD']);
  return methods.join(', ');
}

// The event stream gets the security headers every other response carries, and is neither
// cached nor buffered by a proxy.
export const EVENT_HEADERS = {
  ...SECURITY,
  'content-type': 'text/event-stream',
  'cache-control': 'no-store',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
};
