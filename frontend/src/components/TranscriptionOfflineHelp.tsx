import React, { useEffect, useState } from 'react';
import { join } from '@tauri-apps/api/path';
import { ParakeetAPI } from '@/lib/parakeet';

interface TranscriptionOfflineHelpProps {
  provider: 'whisper' | 'parakeet';
  modelName: string;
  modelPath?: string;
}

export function TranscriptionOfflineHelp({ provider, modelName, modelPath }: TranscriptionOfflineHelpProps) {
  const [resolvedPath, setResolvedPath] = useState<string>();

  useEffect(() => {
    if (modelPath || provider !== 'parakeet') return;
    let disposed = false;
    ParakeetAPI.getModelsDirectory()
      .then(directory => join(directory, modelName))
      .then(path => { if (!disposed) setResolvedPath(path); })
      .catch(() => { /* Keep the manual fallback visible if the native path is unavailable. */ });
    return () => { disposed = true; };
  }, [provider, modelName, modelPath]);

  const path = modelPath || resolvedPath;
  const whisperFile = `ggml-${modelName}.bin`;
  const parakeetVersion = modelName === 'parakeet-tdt-0.6b-v2-int8' ? 'v2'
    : modelName === 'parakeet-tdt-0.6b-v3-int8' ? 'v3' : null;
  const source = provider === 'whisper'
    ? `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${whisperFile}`
    : parakeetVersion
      ? `https://huggingface.co/buckets/zackriya/parakeet-tdt-0.6b-${parakeetVersion}-onnx-bucket/resolve`
      : null;
  const files = provider === 'whisper' ? [whisperFile]
    : ['encoder-model.int8.onnx', 'decoder_joint-model.int8.onnx', 'nemo128.onnx', 'vocab.txt'];

  return (
    <div role="note" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-gray-800"
      onClick={event => event.stopPropagation()}>
      <p className="font-semibold">Download failed? Offline / air-gapped installation</p>
      <ol className="mt-2 list-decimal space-y-2 pl-4">
        <li>
          Download the complete model files for <strong>{modelName}</strong>.
          {source ? (
            <>
              <p className="mt-1 break-all select-text">{source}</p>
              {provider === 'parakeet' && <p>Append each filename below to this URL with a slash.</p>}
              <ul className="list-disc pl-4">
                {files.map(file => <li key={file}><code>{file}</code></li>)}
              </ul>
            </>
          ) : (
            <p className="mt-1">
              Required model directory:
              <span className="mt-1 block break-all select-text font-mono">
                {path || 'Path unavailable. Open transcription model settings to find the model location.'}
              </span>
            </p>
          )}
        </li>
        <li>
          {provider === 'whisper' ? 'Save the model file at this exact path:' : 'Copy all model files directly into this directory, keeping their filenames:'}
          <p className="mt-1 break-all select-text font-mono">
            {path || 'Path unavailable. Open transcription model settings to find the model location.'}
          </p>
        </li>
        <li>
          Restart Meetily, open transcription settings and select the installed model.
        </li>
      </ol>
    </div>
  );
}
