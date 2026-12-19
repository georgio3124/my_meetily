'use client';

import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { appDataDir, join } from '@tauri-apps/api/path';
import { toast } from 'sonner';
import { RecordingStatus, useRecordingState } from '@/contexts/RecordingStateContext';
import { recordingService } from '@/services/recordingService';
import { useRecordingStart } from '@/hooks/useRecordingStart';

const ignoreRecordingState = () => {};

// Mounted in the persistent post-processing provider, so this also works on
// settings/meeting pages and while another application has keyboard focus.
export function useRecordingShortcut(
  enabled: boolean,
  handleRecordingStop: (callApi: boolean) => Promise<void>
) {
  const { isRecording, status, setStatus } = useRecordingState();
  const { handleRecordingStart } = useRecordingStart(
    isRecording, ignoreRecordingState, undefined, false
  );
  const busy = useRef(false);
  const latest = useRef({ status, handleRecordingStart, handleRecordingStop, setStatus });
  latest.current = { status, handleRecordingStart, handleRecordingStop, setStatus };

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const toggle = async () => {
      const current = latest.current;
      if (busy.current || [
        RecordingStatus.STARTING,
        RecordingStatus.STOPPING,
        RecordingStatus.PROCESSING_TRANSCRIPTS,
        RecordingStatus.SAVING,
      ].includes(current.status)) return;

      busy.current = true;
      try {
        // Ask the backend rather than trusting a potentially delayed UI event.
        if (await recordingService.isRecording()) {
          const savePath = await join(
            await appDataDir(),
            `recording-${new Date().toISOString().replace(/[:.]/g, '-')}.wav`
          );
          const outcome = await recordingService.stopRecording(savePath);
          if (outcome === 'stopped') {
            await current.handleRecordingStop(true);
          }
        } else {
          await current.handleRecordingStart();
        }
      } catch (error) {
        console.error('[RecordingShortcut] Recording action failed:', error);
        // Recover a failed stop without bypassing the normal save flow.
        if (await recordingService.isRecording().catch(() => false)) {
          current.setStatus(RecordingStatus.RECORDING);
        }
        toast.error('Unable to change recording state. Please check Meetily and try again.');
      } finally {
        busy.current = false;
      }
    };

    const setup = async () => {
      try {
        const cleanup = await listen('recording-shortcut-toggle', () => {
          if (!cancelled) void toggle();
        });
        if (cancelled) { cleanup(); return; }
        unlisten = cleanup;
        await invoke('register_recording_shortcut');
      } catch (error) {
        if (!cancelled) {
          console.error('[RecordingShortcut] Shortcut setup failed:', error);
          toast.error('Global shortcut unavailable', { description: String(error) });
        }
      }
    };
    void setup();
    return () => { cancelled = true; unlisten?.(); };
  }, [enabled]);
}
