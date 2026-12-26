import { signal } from '@angular/core';

// The practice page has one active microphone session.
const level = signal(0);
export const microphoneLevel = level.asReadonly();
let detach: (() => void) | undefined;

export function stopMicLevel(): void {
  detach?.();
  detach = undefined;
  level.set(0);
}

export function watchMicLevel(source: MediaStreamAudioSourceNode): MediaStreamAudioSourceNode {
  stopMicLevel();
  const analyser = source.context.createAnalyser();
  analyser.fftSize = 1024;
  const samples = new Float32Array(analyser.fftSize);
  const tracks = source.mediaStream.getAudioTracks();
  // Tap the existing source. The analyser has no speaker output.
  source.connect(analyser);

  const timer = window.setInterval(() => {
    if (source.context.state === 'closed' || tracks.every(track => track.readyState === 'ended')) {
      stopMicLevel();
      return;
    }
    analyser.getFloatTimeDomainData(samples);
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    const rms = Math.sqrt(energy / samples.length);
    // Ignore a little room noise and give normal speech a visible range.
    const target = Math.min(1, Math.max(0, (rms - 0.012) * 10));
    level.set(Math.round(target * 40) / 40);
  }, 60);

  detach = () => {
    window.clearInterval(timer);
    // Only remove our tap. The same source also feeds the PCM worklet.
    try { source.disconnect(analyser); } catch (error) {
      if (!(error instanceof DOMException && error.name === 'InvalidAccessError')) throw error;
    }
    analyser.disconnect();
  };
  return source;
}
