import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const originalState = { ...await import('../../src/contexts/RecordingStateContext') };
const originalStart = { ...await import('../../src/hooks/useRecordingStart') };
const originalService = { ...await import('../../src/services/recordingService') };
const originalCore = { ...await import('@tauri-apps/api/core') };
const originalPath = { ...await import('@tauri-apps/api/path') };
const originalEvent = { ...await import('@tauri-apps/api/event') };
const originalToast = { ...await import('sonner') };
afterAll(() => {
  mock.module('../../src/contexts/RecordingStateContext', () => originalState);
  mock.module('../../src/hooks/useRecordingStart', () => originalStart);
  mock.module('../../src/services/recordingService', () => originalService);
  mock.module('@tauri-apps/api/core', () => originalCore);
  mock.module('@tauri-apps/api/path', () => originalPath);
  mock.module('@tauri-apps/api/event', () => originalEvent);
  mock.module('sonner', () => originalToast);
});

const statuses = {
  IDLE: 'idle', STARTING: 'starting', RECORDING: 'recording', STOPPING: 'stopping',
  PROCESSING_TRANSCRIPTS: 'processing', SAVING: 'saving',
};
let status = statuses.IDLE;
const setStatus = mock(() => {});
mock.module('../../src/contexts/RecordingStateContext', () => ({
  RecordingStatus: statuses,
  useRecordingState: () => ({ status, isRecording: status === statuses.RECORDING, setStatus }),
}));
const start = mock(async () => {});
const useStart = mock(() => ({ handleRecordingStart: start }));
mock.module('../../src/hooks/useRecordingStart', () => ({ useRecordingStart: useStart }));
const isRecording = mock(async () => false);
const stop = mock(async () => 'stopped');
mock.module('../../src/services/recordingService', () => ({
  recordingService: { isRecording, stopRecording: stop },
}));
const invoke = mock(async () => {});
mock.module('@tauri-apps/api/core', () => ({ invoke }));
mock.module('@tauri-apps/api/path', () => ({
  appDataDir: async () => 'app-data',
  join: async (...parts: string[]) => parts.join('/'),
}));
let onToggle: () => void;
const unlisten = mock(() => {});
let registerListener: () => Promise<() => void>;
const listen = mock(async (_name: string, callback: () => void) => {
  onToggle = callback;
  return registerListener();
});
mock.module('@tauri-apps/api/event', () => ({ listen }));
const notify = mock(() => {});
mock.module('sonner', () => ({ toast: { error: notify } }));
const { useRecordingShortcut } = await import('../../src/hooks/useRecordingShortcut');

const postProcess = mock(async (_callApi: boolean) => {});
function Harness({ enabled = true }: { enabled?: boolean }) {
  useRecordingShortcut(enabled, postProcess);
  return null;
}
let renderer: ReactTestRenderer | undefined;
async function mount(enabled = true) {
  await act(async () => { renderer = create(<Harness enabled={enabled} />); });
}
async function trigger() {
  await act(async () => { onToggle(); });
}
beforeEach(() => {
  status = statuses.IDLE;
  for (const fn of [start, useStart, isRecording, stop, invoke, listen, unlisten, notify, postProcess, setStatus]) {
    fn.mockClear();
  }
  isRecording.mockImplementation(async () => false);
  stop.mockImplementation(async () => 'stopped');
  start.mockImplementation(async () => {});
  postProcess.mockImplementation(async () => {});
  invoke.mockImplementation(async () => {});
  registerListener = async () => unlisten;
});
afterEach(async () => {
  await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

describe('global recording shortcut', () => {
  test('registers after listening and reuses start without page auto-start listeners', async () => {
    await mount();
    expect(listen).toHaveBeenCalledWith('recording-shortcut-toggle', expect.any(Function));
    expect(invoke).toHaveBeenCalledWith('register_recording_shortcut');
    expect(useStart).toHaveBeenCalledWith(false, expect.any(Function), undefined, false);
    await trigger();
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  test('stops an active recording using backend state, then saves once', async () => {
    // UI still idle: native state is authoritative, also for paused recordings.
    isRecording.mockImplementation(async () => true);
    await mount();
    await trigger();
    expect(stop).toHaveBeenCalledWith(expect.stringMatching(/^app-data\/recording-.*\.wav$/));
    expect(postProcess).toHaveBeenCalledWith(true);
    expect(start).not.toHaveBeenCalled();
  });

  for (const outcome of ['already_stopping', 'not_active']) {
    test(`does not duplicate saving for ${outcome}`, async () => {
      isRecording.mockImplementation(async () => true);
      stop.mockImplementation(async () => outcome);
      await mount();
      await trigger();
      expect(postProcess).not.toHaveBeenCalled();
    });
  }

  for (const blocked of [statuses.STARTING, statuses.STOPPING, statuses.PROCESSING_TRANSCRIPTS, statuses.SAVING]) {
    test(`ignores shortcut while ${blocked}`, async () => {
      status = blocked;
      await mount();
      await trigger();
      expect(isRecording).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });
  }

  test('ignores repeated actions until start completes', async () => {
    let finish!: () => void;
    start.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    await mount();
    await trigger();
    await trigger();
    expect(start).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
  });

  test('stays locked through post-processing', async () => {
    isRecording.mockImplementation(async () => true);
    let finish!: () => void;
    postProcess.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    await mount();
    await trigger();
    await trigger();
    expect(stop).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
  });

  test('uses the latest lifecycle state without re-registering', async () => {
    await mount();
    status = statuses.SAVING;
    await act(async () => { renderer!.update(<Harness />); });
    await trigger();
    expect(start).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  test('does not register during onboarding', async () => {
    await mount(false);
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  test('cleans up a listener that resolves after unmount', async () => {
    let finish!: (cleanup: () => void) => void;
    registerListener = () => new Promise(resolve => { finish = resolve; });
    await mount();
    await act(async () => { renderer!.unmount(); });
    await act(async () => { finish(unlisten); });
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  test('reports an unavailable shortcut without disabling button recording', async () => {
    invoke.mockImplementation(async () => { throw new Error('Shortcut already in use'); });
    await mount();
    expect(notify).toHaveBeenCalledWith('Global shortcut unavailable', expect.any(Object));
    expect(start).not.toHaveBeenCalled();
  });

  test('releases the latch and restores recording status after a failed stop', async () => {
    isRecording.mockImplementation(async () => true);
    stop.mockImplementation(async () => { throw new Error('synthetic stop failure'); });
    await mount();
    await trigger();
    expect(setStatus).toHaveBeenCalledWith(statuses.RECORDING);
    expect(notify).toHaveBeenCalled();
    stop.mockImplementation(async () => 'stopped');
    await trigger();
    expect(postProcess).toHaveBeenCalledTimes(1);
  });
});
