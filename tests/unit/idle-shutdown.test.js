import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';

const { createIdleShutdown } = require('../../src/utils/idle-shutdown');
const FOUR_HOURS = 4 * 60 * 60 * 1000;

function request(idle, path, method = 'GET') {
  const response = new EventEmitter();
  idle.middleware({ method, path }, response, () => {});
  return response;
}

describe('managed server idle shutdown', () => {
  let idle;
  let onIdle;
  let busy;

  beforeEach(() => {
    vi.useFakeTimers();
    onIdle = vi.fn();
    busy = false;
    idle = createIdleShutdown(FOUR_HOURS, () => busy, onIdle);
    idle.start();
  });

  afterEach(() => {
    idle.stop();
    vi.useRealTimers();
  });

  it('expires on time despite ongoing health and progress polling', () => {
    for (let hour = 0; hour < 4; hour++) {
      request(idle, '/health').emit('close');
      request(idle, '/api/setup/setup-id/status').emit('close');
      request(idle, '/api/analyses/run-id/status').emit('close');
      request(idle, '/api/analyses/stack/stack-id').emit('close');
      request(idle, '/api/pr/org/repo/1/check-stale').emit('close');
      vi.advanceTimersByTime(FOUR_HOURS / 4 - 1);
      expect(onIdle).not.toHaveBeenCalled();
    }
    vi.advanceTimersByTime(4);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('does not close a slow request and starts a fresh deadline after it ends', () => {
    vi.advanceTimersByTime(FOUR_HOURS - 1);
    const response = request(idle, '/api/pr/org/repo/1/refresh', 'POST');
    vi.advanceTimersByTime(FOUR_HOURS * 2);
    expect(onIdle).not.toHaveBeenCalled();

    response.emit('close');
    vi.advanceTimersByTime(FOUR_HOURS - 1);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('does not close while an asynchronous review is running', () => {
    busy = true;
    vi.advanceTimersByTime(FOUR_HOURS);
    expect(onIdle).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    busy = false;
    idle.touch(); // Native work-completion event.
    vi.advanceTimersByTime(FOUR_HOURS - 1);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });
});
