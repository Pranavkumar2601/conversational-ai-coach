import { Component, signal } from '@angular/core';
// import { RouterOutlet } from '@angular/router';
import { inject } from '@angular/core';
import { Microphone } from './audio/microphone';
import { microphoneLevel } from './audio/microphone-level';
import { backendSocketUrl } from './backend-url';

// DB Backend
interface PracticePhrase {
  id: number;
  original_phrase: string;
  improved_phrase: string;
  explanation: string;
  created_at: string;
}

type DimensionResult =
  | { status: 'scored'; score: number; reason: string; evidence_quote: string }
  | { status: 'insufficient_evidence'; reason: string };

interface AnswerScore {
  relevance: DimensionResult;
  correctness_or_judgment: DimensionResult;
  depth: DimensionResult;
  clarity: DimensionResult;
  scored_count: number;
  average_score: number | null;
  improvement: string | null;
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
  readonly currentQuestion = this.microphone.currentQuestion;
  readonly currentAnswer = this.microphone.currentAnswer;
  readonly previousTurn = this.microphone.previousTurn;
  readonly interviewTranscript = this.microphone.interviewTranscript;
  readonly checkingTranscript = signal(false);
  readonly transcriptCheckMessage = signal('');
  readonly micStatus = signal<'idle' | 'requesting' | 'listening'>('idle');

    // mode selection
  readonly coachModes = signal <{id: string; label: string}[]>([]);
  readonly selectedMode = signal(' ');
  readonly modeLoadError = signal(' ');
  readonly phrases = signal<PracticePhrase[]>([]);
  readonly micLevel = microphoneLevel;
  readonly historyStatus = signal<'idle' | 'loading' | 'loaded' | 'error'>("idle");
  readonly activeTab = signal<'coach'| 'interview'>('coach');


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



  async checkTranscript(): Promise<void> {
    const turns = this.interviewTranscript();
    if (this.checkingTranscript() || turns.length === 0) return;

    this.checkingTranscript.set(true);
    this.transcriptCheckMessage.set('');

    try {
      const response = await fetch('/interviews/transcript/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turns }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result: { received_turns: number } = await response.json();
      this.transcriptCheckMessage.set(
        `Backend received ${result.received_turns} answered turns.`,
      );
    } catch {
      this.transcriptCheckMessage.set(
        'Could not verify the transcript. Check the request in the Network tab.',
      );
    } finally {
      this.checkingTranscript.set(false);
    }
  }



  async loadHistory(): Promise<void> {
  if (this.historyStatus() === 'loading') return;

  this.historyStatus.set('loading');

  try {
    const response = await fetch('/practice/phrases');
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
    const response = await fetch(`/practice/phrases/${id}`, { method: 'DELETE' }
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

readonly evaluationBusy = signal(false);
readonly evaluationProvider = signal<'gemini' | 'nvidia'>('gemini');
readonly evaluationError = signal('');
readonly scoredTurn = signal<{
  question: string;
  answer: string;
  result: AnswerScore;
} | null>(null);

  async evaluateTurn(turn: { question: string; answer: string }): Promise<void> {
    if (this.evaluationBusy()) return;

    this.evaluationBusy.set(true);
    this.evaluationError.set('');
    this.scoredTurn.set(null);

    try {
      const provider = this.evaluationProvider();
      const headers = new Headers({ 'Content-Type': 'application/json' });
      const key = this.providerKeys()[provider];

      if (key) {
        headers.set(provider === 'nvidia' ? 'X-Nvidia-Key' : 'X-Gemini-Key', key);
      }

      const response = await fetch(`/interviews/evaluate-answer?provider=${provider}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(turn),
      });


      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(
          typeof body?.detail === 'string'
            ? body.detail
            : `Evaluation failed (HTTP ${response.status}).`
        );
      }

      const result: AnswerScore = await response.json();
      this.scoredTurn.set({ ...turn, result });
    } catch (error) {
      this.evaluationError.set(
        error instanceof Error ? error.message : 'Could not evaluate this answer.'
      );
    } finally {
      this.evaluationBusy.set(false);
    }
  }

  readonly scoreDimensions = [
  { key: 'relevance', label: 'Relevance' },
  { key: 'correctness_or_judgment', label: 'Correctness or judgment' },
  { key: 'depth', label: 'Depth' },
  { key: 'clarity', label: 'Clarity' },
] as const;


  toggleMute():void{this.microphone.toggleMute();} //mute unmute

  async ngOnInit(): Promise<void> {
    try {
      const response = await fetch('/coach-modes');
      if (!response.ok) throw new Error("Could not load modes");

        const modes: {id: string; label:string }[] = await response.json();
        const practiceModes = modes.filter(mode => mode.id !== 'mock-interview');
        this.coachModes.set(practiceModes);
        this.selectedMode.set(practiceModes[0]?.id ?? '');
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
      const modeId = this.activeTab() === 'interview' ? 'mock-interview' : this.selectedMode();
      await this.microphone.start(modeId,geminiKey);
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
    
    const socket = new WebSocket(backendSocketUrl('/ws/practice'));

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

      const socket = new WebSocket(backendSocketUrl('/ws/practice'));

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
