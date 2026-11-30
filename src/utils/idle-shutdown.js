// Readiness probes and polling must not keep an unattended server up.
const PASSIVE_PATH = /^(?:\/health|\/api\/analyses\/stack\/[^/]+|\/api\/pr\/[^/]+\/[^/]+\/\d+\/check-stale|\/api\/(?:setup\/[^/]+|analyses\/[^/]+|reviews\/[^/]+\/analyses)\/status)\/?$/i;

function createIdleShutdown(timeoutMs, hasActiveWork, onIdle) {
  let requests = 0;
  let timer = null;

  function touch() {
    timer?.refresh();
  }

  function stop() {
    clearTimeout(timer);
    timer = null;
  }

  function start() {
    timer ??= setTimeout(() => {
      if (requests > 0 || hasActiveWork()) {
        touch();
        return;
      }
      stop();
      onIdle();
    }, timeoutMs).unref();
  }

  function middleware(req, res, next) {
    if ((req.method === 'GET' || req.method === 'HEAD') && PASSIVE_PATH.test(req.path)) return next();

    requests++;
    touch();
    res.once('close', () => {
      requests--;
      touch();
    });
    next();
  }

  return { start, stop, touch, middleware };
}

module.exports = { createIdleShutdown };
