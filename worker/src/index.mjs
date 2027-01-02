import { handle } from './handler.mjs';

export { UsageLimiter } from './limiter.mjs';

export default {
  fetch(request, env, ctx) {
    return handle(request, env, { waitUntil: task => ctx.waitUntil(task) });
  },
};
