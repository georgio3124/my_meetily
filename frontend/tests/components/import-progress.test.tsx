import React from 'react';
import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ImportProgressDisplay } from '../../src/components/ImportAudio/ImportProgressDisplay';
import type { ImportProgress } from '../../src/hooks/useImportAudio';

let renderer: ReactTestRenderer | undefined;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const clearInterval = mock(() => {});
let tick: () => void;

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  mock.restore();
  clearInterval.mockClear();
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

function render(progress: ImportProgress | null) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      setInterval: (callback: () => void) => { tick = callback; return 42; },
      clearInterval,
    },
  });
  act(() => { renderer = create(<ImportProgressDisplay progress={progress} />); });
}

function text() {
  return renderer!.root.findAllByType('p')
    .map(node => node.children.join('')).join('\n');
}

test('first segment has an explicit estimate warm-up message, not a fake ETA', () => {
  render({
    stage: 'transcribing', progress_percentage: 30, message: 'Transcribing segment 1...',
    transcription: { completed_segments: 0, total_segments: 103, remaining_seconds: null },
  });
  expect(text()).toContain('0 / 103 segments completed');
  expect(text()).toContain('Estimating time remaining after the first segment');
  expect(text()).not.toContain('Estimated transcription remaining:');
});

test('completed work updates the bar and shows the measured estimate', () => {
  render({
    stage: 'transcribing', progress_percentage: 42, message: 'Transcribed 1 of 4 segments',
    transcription: { completed_segments: 1, total_segments: 4, remaining_seconds: 90.2 },
  });
  expect(renderer!.root.findByProps({ role: 'progressbar' }).props['aria-valuenow']).toBe(42);
  expect(text()).toContain('1 / 4 segments completed');
  expect(text()).toContain('Estimated transcription remaining: ~1m 31s');
});

test('elapsed time advances without backend events, then the timer is cleaned up', () => {
  const now = spyOn(performance, 'now').mockReturnValue(0);
  render(null);
  now.mockReturnValue(65000);
  act(() => tick());
  expect(text()).toContain('Elapsed time: 1m 5s');
  act(() => renderer!.unmount());
  renderer = undefined;
  expect(clearInterval).toHaveBeenCalledWith(42);
});

test('saving clears the transcription estimate and old payloads remain supported', () => {
  render({ stage: 'transcribing', progress_percentage: 30, message: 'Loading engine' });
  expect(text()).toContain('Loading transcription model');
  act(() => renderer!.update(
    <ImportProgressDisplay progress={{ stage: 'saving', progress_percentage: 90, message: 'Saving' }} />
  ));
  expect(text()).not.toContain('remaining');
});
