import { handle } from './handler.mjs';

export { UsageLimiter } from './limiter.mjs';

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
