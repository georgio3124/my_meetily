import React from 'react';
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { TranscriptionOfflineHelp } from '../../src/components/TranscriptionOfflineHelp';

test('Whisper offline instructions use the requested file and native model path', () => {
  const html = renderToStaticMarkup(
    <TranscriptionOfflineHelp provider="whisper" modelName="small-q5_1"
      modelPath="C:\models\ggml-small-q5_1.bin" />
  );
  expect(html).toContain('Offline / air-gapped installation');
  expect(html).toContain('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin');
  expect(html).toContain('C:\\models\\ggml-small-q5_1.bin');
  expect(html).toContain('Restart Meetily');
});

for (const version of ['v2', 'v3']) {
  test(`Parakeet ${version} instructions list the matching source and all required files`, () => {
    const modelName = `parakeet-tdt-0.6b-${version}-int8`;
    const html = renderToStaticMarkup(
      <TranscriptionOfflineHelp provider="parakeet" modelName={modelName}
        modelPath={`/models/parakeet/${modelName}`} />
    );
    expect(html).toContain(`https://huggingface.co/buckets/zackriya/parakeet-tdt-0.6b-${version}-onnx-bucket/resolve`);
    for (const file of ['encoder-model.int8.onnx', 'decoder_joint-model.int8.onnx', 'nemo128.onnx', 'vocab.txt']) {
      expect(html).toContain(file);
    }
    expect(html).toContain(`/models/parakeet/${modelName}`);
  });
}

test('missing native path keeps instructions visible without inventing a platform path', () => {
  const html = renderToStaticMarkup(
    <TranscriptionOfflineHelp provider="parakeet" modelName="parakeet-tdt-0.6b-v3-int8" />
  );
  expect(html).toContain('Path unavailable');
  expect(html).toContain('Open transcription model settings');
});

test('model without a known download source shows its exact directory instead of suggesting another installation', () => {
  const html = renderToStaticMarkup(
    <TranscriptionOfflineHelp provider="parakeet" modelName="parakeet-tdt-0.6b-v3-fp32"
      modelPath="C:\models\parakeet\parakeet-tdt-0.6b-v3-fp32" />
  );
  expect(html).toContain('Required model directory:');
  expect(html).toContain('C:\\models\\parakeet\\parakeet-tdt-0.6b-v3-fp32');
  expect(html).not.toContain('Use another Meetily installation');
});
