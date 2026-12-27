import { Component, signal } from '@angular/core';
// import { RouterOutlet } from '@angular/router';
import { inject } from '@angular/core';
import { Microphone } from './audio/microphone';
import { microphoneLevel } from './audio/microphone-level';

// DB Backend
interface PracticePhrase {
  id: number;
  original_phrase: string;
  improved_phrase: string;
  explanation: string;
  created_at: string;
}

// api keys setup

type ProviderId = 'gemini' | 'openai' | 'claude' | 'nvidia';


@Component({
  selector: 'app-root',
  // imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  // protected readonly title = signal('frontend');
  private readonly microphone = inject(Microphone);
  readonly playbackUrl= this.microphone.playbackUrl;
  readonly isMuted = this.microphone.isMuted; 
  readonly coachSpeaking = this.microphone.coachSpeaking;
  readonly usage = this.microphone.usage;
  readonly micStatus = signal<'idle' | 'requesting' | 'listening'>('idle');

    // mode selection
  readonly coachModes = signal <{id: string; label: string}[]>([]);
  readonly selectedMode = signal(' ');
  readonly modeLoadError = signal(' ');
  readonly phrases = signal<PracticePhrase[]>([]);
  readonly micLevel = microphoneLevel;
  readonly historyStatus = signal<'idle' | 'loading' | 'loaded' | 'error'>("idle");
  

  readonly providers: {id: ProviderId; label: string} [] =[
    {id: 'gemini', label: "Gemini"},
    {id: 'openai', label: "OpenAi"},
    { id: 'claude', label: 'Claude (Anthropic)' },
    { id: 'nvidia', label: 'NVIDIA' },
  ];

  readonly providerKeys = signal<Partial<Record<ProviderId, string>>>({});
  readonly editingProvider = signal<ProviderId | null>(null);
  readonly draftKey = signal(' ');

  editKey(provider: ProviderId, input: HTMLInputElement): void {
  this.draftKey.set('');
  this.editingProvider.set(provider);

  // Wait until Angular reveals the input before moving keyboard focus.
  requestAnimationFrame(() => input.focus());
  }

  confirmKey(provider: ProviderId): void {
    const key = this.draftKey().trim();
    if (!key || this.editingProvider() !== provider) return;

    this.providerKeys.update(keys => ({ ...keys, [provider]: key }));
    this.cancelKeyEdit();
  }

  cancelKeyEdit(): void {
    this.draftKey.set('');
    this.editingProvider.set(null);
  }

  removeKey(provider: ProviderId): void {
    this.providerKeys.update(keys => {
      const updated = { ...keys };
      delete updated[provider];
      return updated;
    });
    this.cancelKeyEdit();
  }

  async loadHistory(): Promise<void> {
  if (this.historyStatus() === 'loading') return;

  this.historyStatus.set('loading');

  try {
    const response = await fetch('http://127.0.0.1:8000/practice/phrases');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const phrases: PracticePhrase[] = await response.json();
    this.phrases.set(phrases);
    this.historyStatus.set('loaded');
  } catch (error) {
    console.error('Could not load practice history:', error);
    this.historyStatus.set('error');
  }
} 

readonly deletingPhraseId = signal<number | null>(null);
readonly deleteError =signal("");

async deletePhrase(id: number): Promise<void>  {
  if (this.deletingPhraseId() !== null) return;

  this.deletingPhraseId.set(id);
  this.deleteError.set('');

  try {
    const response = await fetch(
       `http://127.0.0.1:8000/practice/phrases/${id}`,
       {method: 'DELETE'}
    );

    if (response.status !== 204 && response.status !== 404) {
      throw new Error(`HTTP ${response.status}`);
    }

    this.phrases.update(phrases => phrases.filter(phrase =>phrase.id !== id));
  }catch (error) {
    console.error('Could not delete phrase:' , error);
    this.deleteError.set('Could not delete this phrase. Please try again.');

  }finally{
    this.deletingPhraseId.set(null);
  }

}



  toggleMute():void{this.microphone.toggleMute();} //mute unmute

  async ngOnInit(): Promise<void> {
    try {
      const response = await fetch('http://127.0.0.1:8000/coach-modes');
      if (!response.ok) throw new Error("Could not load modes");

        const modes: {id: string; label:string }[] = await response.json();
        this.coachModes.set(modes);
        this.selectedMode.set(modes[0]?.id ?? '');
    }catch {
      this.modeLoadError.set('Could not load coach modes. Check backend and refresh.');
    }
  }


  // websocket signalling
  async startMicrophone(): Promise<void>{
    if(this.micStatus() !== 'idle') return;

    this.micStatus.set('requesting');

    try{
      const geminiKey = this.providerKeys().gemini ?? '';
      await this.microphone.start(this.selectedMode(),geminiKey);
      this.micStatus.set('listening');
    }catch(error){
      this.micStatus.set('idle');
      console.error('Could not start the microphone:' , error);
    }
  }


  stopMicrophone(): void {
    this.microphone.stop();
    this.micStatus.set('idle');
  }

  //Backend Connection

  testConnection(): void{
    
    const socket = new WebSocket('ws://127.0.0.1:8000/ws/practice');

    socket.addEventListener('open', () => {
      socket.send("hello from angular");

    });

    socket.addEventListener('message', (event)=> {
      console.log('Bakend reply:', event.data);
      socket.close();
    });

    socket.addEventListener('error',() => {
      console.error('Websocket connection failed. Check that backend is running.');
    });
  }

  
  async sendRecording(): Promise<void> {
    const url = this.playbackUrl();
    if (!url) return;

    try{
      const response = await fetch(url);
      const recording = await response.blob();

      const socket = new WebSocket('ws://127.0.0.1:8000/ws/practice');

      socket.addEventListener('open', () => {
        console.log('Angular sending:', recording.size, 'bytes');
        socket.send(recording)
      });

      socket.addEventListener('message', (event) => {
        console.log('Backend reply:', event.data);
        socket.close();
      });

      socket.addEventListener('error', () => {
        console.error('Could not send the recording. Check the server is running');

      });

    }catch(error){
      console.error('Could not read the recording:', error);
    }

    
    
  }



}
