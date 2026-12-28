import { signal,Injectable, computed } from '@angular/core';
import { sample, single } from 'rxjs';
import { webSocket } from 'rxjs/webSocket';
import { stopMicLevel, watchMicLevel } from './microphone-level';
import { backendSocketUrl } from '../backend-url';
import { SignalFormControl } from '@angular/forms/signals/compat';


interface InterviewTurn{
  question:string;
  answer:string;
}

@Injectable({
  providedIn: 'root',
})


export class Microphone {

  // MediaStream represents the live input.
  private stream : MediaStream | null = null 

  private recorder: MediaRecorder | null =null // to record the media stream

  private audioContext : AudioContext | null = null;

  private flushPcm: (() => Promise<void>) | null = null;

  readonly playbackUrl = signal<string | null>(null);
  
  readonly isMuted = signal(false);
  
  readonly coachSpeaking = signal(false);

  readonly usage = signal<{inputTokens: number | null; outputTokens: number | null; sessionTokens: number;} | null>(null);

  readonly currentQuestion = signal('');

  readonly currentAnswer = signal('');

  private readonly transcriptKey = 'sakha.interviewTranscript.v1';

  // readonly previousTurn = signal<{question:string; answer: string} | null>(null);
  private readonly completedTurns = signal<InterviewTurn[]>(this.restoreTranscript());


  readonly previousTurn = computed(() => {
    const turns = this.completedTurns();
    return turns.length ? turns[turns.length -1] : null;
  });

  readonly interviewTranscript = computed(() => {
    const question = this.currentQuestion().trim();
    const answer = this.currentAnswer().trim();
    const completed = this.completedTurns();

    return question && answer 
      ? [...completed, {question,answer}]
      :completed;

  });

  

  private restoreTranscript(): InterviewTurn[] {
    try {
      const raw = sessionStorage.getItem(this.transcriptKey);
      if (!raw) return [];

      const turns: unknown = JSON.parse(raw);
      if (!Array.isArray(turns)) return [];

      return turns.filter((turn): turn is InterviewTurn =>
        turn !== null &&
        typeof turn === 'object' &&
        typeof turn.question === 'string' &&
        typeof turn.answer === 'string'
      );
    } catch {
      return [];
    }
  }

  private saveTranscript(turns: InterviewTurn[]): void {
    try {
      sessionStorage.setItem(this.transcriptKey, JSON.stringify(turns));
    } catch {
      // The in-memory transcript is still available if browser storage is full or disabled.
    }
  }
  
  async start(mode: string, geminiKey = ''): Promise<void> {
    let nextPlaybackTime =0;

    const activePlayers = new Set<AudioBufferSourceNode>();
    

    if(this.stream) return;

    this.usage.set(null); //resets meter
    this.currentQuestion.set('');
    this.currentAnswer.set('');
    this.completedTurns.set([]);

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio : true,
      video: false,
    });

    this.recorder = new MediaRecorder(this.stream);
    // this.recorder.addEventListener('dataavailable', (event) => {
    //   // console.log('Recorded audio:', event.data.size, 'bytes', event.data.type);
    //   if(event.data.size === 0) return;

    //   const previousUrl = this.playbackUrl();
    //   const newUrl = URL.createObjectURL(event.data);

    //   this.playbackUrl.set(newUrl);

    //   if(previousUrl){
    //     URL.revokeObjectURL(previousUrl);
    //   }
    // });
    // this. recorder.start();

    try{
      const context = new AudioContext({sampleRate: 16000});
      this.audioContext = context;

      await context.resume();
      await context.audioWorklet.addModule('/pcm-capture.worklet.js');

      console.log('PCM worklet load at', context.sampleRate, 'Hz');

      // const source = context.createMediaStreamSource(this.stream);
      const source = watchMicLevel(context.createMediaStreamSource(this.stream)); //brings your existing microphone stream into the 16 kHz audio context.
      const capture = new AudioWorkletNode(context, 'pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
      }); //creates an instance of the processor you registered as 'pcm-capture'.

      // capture.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      // console.log('First PCM block:', event.data.byteLength, 'bytes');
      // capture.port.onmessage = null;
      // };
      // const pcmSocket = new WebSocket('ws://127.0.0.1:8000/ws/practice');
      // const pcmSocket = new WebSocket('ws://127.0.0.1:8000/ws/voice');
      const voiceUrl = backendSocketUrl('/ws/voice');
      voiceUrl.searchParams.set('mode', mode);
      const pcmSocket = new WebSocket(voiceUrl);
      pcmSocket.binaryType = 'arraybuffer';
      let replyBytesReceived = 0;
      let bytesSent = 0;

      let finishFlush: (() => void) | undefined;

      this.flushPcm = () => {
      stopMicLevel();
      source.disconnect();

      return new Promise<void>((resolve) => {
      const timeout = window.setTimeout(() => {
      console.warn('PCM flush timed out; the last partial packet may be missing.');
      resolve();
      }, 1000);

      finishFlush = () => {
      window.clearTimeout(timeout);
      resolve();
      };

      capture.port.postMessage('flush');
      });
      };

      capture.port.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      if (event.data === 'flushed') {
      console.log('PCM flush acknowledged. Final partial packet:', bytesSent % 1280, 'bytes');
      finishFlush?.();
      return;
      }

      if (!(event.data instanceof ArrayBuffer)) return;
      if (pcmSocket.readyState !== WebSocket.OPEN) return;

      pcmSocket.send(event.data);
      bytesSent += event.data.byteLength;
      };

    //   pcmSocket.addEventListener('open', () => {
    //   if (context.state === 'closed') {
    //   pcmSocket.close();
    //   return;
    // }

    //   source.connect(capture);
    //   console.log('PCM streaming started');
    // });
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          window.clearTimeout(timer);
          pcmSocket.removeEventListener('message', onReady);
          pcmSocket.removeEventListener('error', onFailure);
          pcmSocket.removeEventListener('close', onFailure);
        };

        const onFailure = () => {
          cleanup();
          pcmSocket.close();
          reject(new Error('Voice setup failed. Check the Gemini key and model.'));
        };

        const onReady = (event: MessageEvent) => {
          try {
            if (
              typeof event.data !== 'string' ||
              JSON.parse(event.data).type !== 'voice-ready'
            ) {
              onFailure();
              return;
            }
          } catch {
            onFailure();
            return;
          }

          cleanup();
          resolve();
        };

        const timer = window.setTimeout(onFailure, 20_000);

        pcmSocket.addEventListener('message', onReady);
        pcmSocket.addEventListener('error', onFailure);
        pcmSocket.addEventListener('close', onFailure);

        pcmSocket.addEventListener('open', () => {
          pcmSocket.send(JSON.stringify({
            type: 'voice-setup',
            apiKey: geminiKey,
          }));
        }, { once: true });
      });

      source.connect(capture);


      pcmSocket.addEventListener('message', (event: MessageEvent) => {
        if (event.data instanceof ArrayBuffer) {
          // if (replyBytesReceived === 0) {
          //   console.log('First Gemini audio chunk reached Angular');
          // }

          // replyBytesReceived += event.data.byteLength;
          // return;
          const bytes = event.data;
          replyBytesReceived += bytes.byteLength;

          if(context.state !== 'running' || bytes.byteLength === 0) return;

          const pcm = new DataView(bytes);
          const sampleCount = Math.floor(bytes.byteLength / 2);
          if(sampleCount === 0) return;

          const audioBuffer = context.createBuffer(1, sampleCount, 24000);
          const channel = audioBuffer.getChannelData(0);

          for (let i = 0; i< sampleCount; i++){
            channel[i] = pcm.getInt16(i * 2, true) / 32768;
          }

          const player = context.createBufferSource();
          player.buffer = audioBuffer;
          player.connect(context.destination);
          activePlayers.add(player);
          this.coachSpeaking.set(true);
          player.onended = () => {
            activePlayers.delete(player);
            player.disconnect();

            if(activePlayers.size === 0 && this.audioContext === context) { this.coachSpeaking.set(false);}
          };

          const startAt = Math.max(context.currentTime + 0.03, nextPlaybackTime);
          player.start(startAt);
          nextPlaybackTime = startAt + audioBuffer.duration;
          return;
        }

        const summary = JSON.parse(event.data);
  //         console.log('[voice-debug-v2]', summary.type, {
  //   startsTurn: summary.startsTurn,
  //   textLength: typeof summary.text === 'string' ? summary.text.length : 0,
  // });
        

        if (
          summary.type === 'interviewer-transcript' &&
          typeof summary.text === 'string'
        ) {
          if (summary.startsTurn === true) {
            const question = this.currentQuestion();
            
            const answer = this.currentAnswer();

            if (question.trim() && answer.trim()) {
              this.completedTurns.update(turns => [...turns, { question,answer}]);
            }
//             console.log('[next question]', {
//   answerBeingMovedChars: this.currentAnswer().length,
//   atMs: Math.round(performance.now()),
// });
            this.currentAnswer.set('');
          }

          // Every fragment carries the full question text received so far.
          this.currentQuestion.set(summary.text);
          return;
        }

        if (
          summary.type === 'candidate-transcript' &&
          typeof summary.text === 'string'
        ) {
          // Ignore the opening greeting before the first question appears.
          if (this.currentQuestion()) {
            this.currentAnswer.update(answer => answer + summary.text);
            this.saveTranscript(this.interviewTranscript());
            // console.log('[answer applied]', {
          //   fragmentChars: summary.text.length,
          //   currentAnswerChars: this.currentAnswer().length,
          //   previousAnswerChars: this.previousTurn()?.answer.length ?? 0,
          //   atMs: Math.round(performance.now()),
          // });  
          }
          return;
        }

        if (summary.type === 'usage-update') {
          this.usage.set({
            inputTokens: summary.input_tokens,
            outputTokens: summary.output_tokens,
            sessionTokens:  summary.session_tokens,

          });
          return;
        }
        console.log('Voice control event:', summary.type);
        if (summary.type === 'playback-interrupted') {
          // console.log('Players at interruption:', activePlayers.size);
          for(const player of activePlayers) {
            player.stop();
          }

          nextPlaybackTime = context.currentTime;
          this.coachSpeaking.set(false);
          console.log('Gemini playback interrupted');
          return;
        }
        if (summary.type === 'recording-complete') {
          if(mode === 'mock-interview') {
            const turns = this.interviewTranscript();
            if(turns.length >0) {
              this.saveTranscript(turns);
            }
          }
          console.log('PCM bytes sent:', bytesSent);
          console.log('PCM bytes received by Python:', summary.total_bytes);
          console.log('Gemini reply bytes received by Angular:', replyBytesReceived);
        }
      });

      pcmSocket.addEventListener('error', () => {
      console.error('PCM connection failed. Check that FastAPI is running.');
    });

      context.addEventListener('statechange', () => {
      if (context.state !== 'closed') return;

      capture.port.onmessage = null;

      if (pcmSocket.readyState === WebSocket.OPEN) {
      pcmSocket.send('recording-ended');
      }
    });
    } catch(error)
    {
      this.stop();
      throw error;
    }

    const recorder = this.recorder;
    // to find how brower encoded audio till before the blob part of code
    const audioTrack = this.stream.getAudioTracks()[0];

    console.log('Microphone and recorder settings:', {
      recordingFormat: recorder.mimeType, //describes the bytes that MediaRecorder sends to Python.
      microphoneSampleRateHz: audioTrack?.getSettings().sampleRate,//describes the input track
      microphoneChannels: audioTrack?.getSettings().channelCount, //tells us whether the input track reports one channel (mono) or two (stereo).
    });

    const chunks: Blob[] =[];
    const socket = new WebSocket('/ws/practice');
    let nextChunkToSend = 0;
    let recordingEnded = false;

    const sendAvailableChunks = (): void => {
      if(socket.readyState !== WebSocket.OPEN)return;

      while (nextChunkToSend < chunks.length) {
        socket.send(chunks[nextChunkToSend]);
        nextChunkToSend++
      }

      if(recordingEnded) {
        socket.send('recording-ended');
      }
    };

    socket.addEventListener('open', sendAvailableChunks);

    socket.addEventListener('message', (event) => {
      console.log('Live bakend reply:', event.data);
    });

    socket.addEventListener('error', ()=> {
      console.error('Live audio connection failed. Local recording can still continue.');
    });

    recorder.addEventListener('dataavailable', (event) => {

      if(event.data.size === 0)return;

      if(chunks.length === 0){
        console.log('Audio format after recording started:',{
          chunkType: event.data.type,
          recorderType: recorder.mimeType,
        });
      }
      
      chunks.push(event.data);
      sendAvailableChunks();
      console.log(`Chunk ${chunks.length}: ${event.data.size} bytes`);
    });

    recorder.addEventListener('stop', () => {
      recordingEnded = true;
      sendAvailableChunks();// The recorder delivers its final dataavailable event before the stop event.
      if(chunks.length === 0) return;

      const recording = new Blob(chunks, {type: recorder.mimeType});
      const previousUrl = this.playbackUrl();

      this.playbackUrl.set(URL.createObjectURL(recording));

      if(previousUrl){
        URL.revokeObjectURL(previousUrl);
      }

      console.log(`Complete recording: ${recording.size} bytes`);
    });

    recorder.start(250);
  }

  // mute unmute
  toggleMute(): void{
    const track = this.stream?.getAudioTracks()[0];
    if(!track || track.readyState !== 'live') return;

    track.enabled = !track.enabled;
    this.isMuted.set(!track.enabled);
  }

  stop(): void{
    if(this.recorder?.state === 'recording'){
      this.recorder.stop();
    }
    
    this.recorder = null;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.isMuted.set(false);
    this.coachSpeaking.set(false);

    const context = this.audioContext;
    const flush = this.flushPcm;

    this.audioContext = null;
    this.flushPcm = null;

    if (context && context.state !== 'closed') {
      const finished = flush ? flush() : Promise.resolve();

    void finished
    .then(() => context.close())
    .catch(error => console.error('Could not finish PCM capture:', error));

    }
  }
  
}
