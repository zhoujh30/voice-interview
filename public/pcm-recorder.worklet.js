// Runs on the audio thread. Receives mic audio (Float32, mono, already resampled
// to the AudioContext's 16 kHz by the browser) and converts each frame to 16-bit
// PCM, which is what the Gemini Live API expects (audio/pcm;rate=16000).
class PCMRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0]) {
      const channel = input[0]; // Float32Array
      const int16 = new Int16Array(channel.length);
      for (let i = 0; i < channel.length; i++) {
        const s = Math.max(-1, Math.min(1, channel[i]));
        int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      // Transfer the buffer to the main thread (zero-copy).
      this.port.postMessage(int16.buffer, [int16.buffer]);
    }
    return true; // keep processor alive
  }
}

registerProcessor("pcm-recorder", PCMRecorder);
