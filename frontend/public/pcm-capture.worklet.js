class PcmCaptureProcessor extends AudioWorkletProcessor{

    constructor() {
    super();
    this.packetSamples = Math.round(sampleRate * 0.04);
    this.packet = new DataView(new ArrayBuffer(this.packetSamples * 2));
    this.samplesWritten = 0;
    this.port.onmessage = (event) => {
        if(event.data !== 'flush') return;

        if(this.samplesWritten > 0) {
            const validBytes = this.samplesWritten *2;
            const tail = this.packet.buffer.slice(0, validBytes);
            this.port.postMessage(tail, [tail]);
            this.samplesWritten=0;
        }

        this.port.postMessage('flushed'); //flush command so it can send those last samples before Angular closes the audio context
    }
}

    process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples?.length) return true;

    for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    const value = Math.round(clamped * (clamped < 0 ? 32768 : 32767));

    this.packet.setInt16(this.samplesWritten * 2, value, true);
    this.samplesWritten++;

    if (this.samplesWritten === this.packetSamples) {
      const buffer = this.packet.buffer;
      this.port.postMessage(buffer, [buffer]);

      this.packet = new DataView(new ArrayBuffer(this.packetSamples * 2));
      this.samplesWritten = 0;
    }
  }

  return true;
}
}

registerProcessor('pcm-capture', PcmCaptureProcessor);