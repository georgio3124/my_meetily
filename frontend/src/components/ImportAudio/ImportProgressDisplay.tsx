import React, { useEffect, useState } from 'react';
import type { ImportProgress } from '@/hooks/useImportAudio';

function formatTime(seconds: number): string {
  const rounded = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(rounded / 60);
  return minutes > 0 ? `${minutes}m ${rounded % 60}s` : `${rounded}s`;
}

export function ImportProgressDisplay({ progress }: { progress: ImportProgress | null }) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const started = performance.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((performance.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const percentage = Math.max(0, Math.min(progress?.progress_percentage ?? 0, 100));
  const transcription = progress?.transcription;
  const remaining = transcription?.remaining_seconds;

  return (
    <div className="space-y-2">
      <div
        role="progressbar"
        aria-label="Audio import"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
        className="w-full bg-gray-200 rounded-full h-3 overflow-hidden"
      >
        <div
          className="bg-blue-600 h-3 rounded-full transition-all duration-300 ease-out"
          style={{ width: `${percentage}%` }}
        />
      </div>
      <div className="flex justify-between text-xs text-gray-600">
        <span>{progress?.stage || 'Preparing import'}</span>
        <span>{Math.round(percentage)}%</span>
      </div>
      {transcription && (
        <p className="text-sm text-muted-foreground text-center">
          {transcription.completed_segments} / {transcription.total_segments} segments completed
        </p>
      )}
      <div className="text-sm text-muted-foreground text-center space-y-1">
        <p>Elapsed time: {formatTime(elapsedSeconds)}</p>
        {progress?.stage === 'transcribing' && (
          <>
            <p>
              {remaining != null && Number.isFinite(remaining) && remaining > 0
                ? `Estimated transcription remaining: ~${formatTime(remaining)}`
                : transcription && transcription.completed_segments === transcription.total_segments
                  ? 'Finishing transcription...'
                  : transcription
                    ? 'Estimating time remaining after the first segment...'
                    : 'Loading transcription model...'}
            </p>
            <p className="text-xs">
              Progress and estimate update after each segment. A segment can take several minutes.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
