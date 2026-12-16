import type {
  ConcreteLang,
  DictionaryEntry,
  InflectionInfo,
  LangCode,
  SourceLocality,
  TranslationResult,
} from './models';

export type ConfigFieldType = 'string' | 'secret' | 'url' | 'number' | 'boolean' | 'select';

export interface ConfigFieldSchema {
  key: string;
  label: string;
  type: ConfigFieldType;
  required?: boolean;
  defaultValue?: string | number | boolean;
  placeholder?: string;
  helpText?: string;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  /** Strictly stored in chrome.storage.local under glossa_secrets; never synced or exported */
  secret?: boolean;
}

export interface ProviderHealth {
  ok: boolean;
  status: 'ready' | 'downloadable' | 'downloading' | 'unconfigured' | 'degraded' | 'unavailable';
  latencyMs?: number;
  message?: string;
}

export interface ProviderContext {
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  signal: AbortSignal;
  onChunk?: (partialText: string) => void;
  /** Optional bridge allowing background orchestrator to invoke Built-in AI in an active/offscreen window */
  invokeWindowBuiltIn?: (req: BuiltInBridgeRequest) => Promise<BuiltInBridgeResponse>;
}

export interface BuiltInBridgeRequest {
  action: 'availability' | 'translate' | 'detect';
  sourceLanguage?: string;
  targetLanguage?: string;
  text?: string;
  expectedInputLanguages?: string[];
}

export interface BuiltInBridgeResponse {
  ok: boolean;
  availability?: 'available' | 'downloadable' | 'downloading' | 'unavailable';
  translatedText?: string;
  detections?: Array<{ detectedLanguage: string; confidence: number }>;
  errorCode?: string;
  errorMessage?: string;
}

export class ProviderError extends Error {
  constructor(
    public readonly providerId: string,
    public readonly code:
      | 'NOT_FOUND'
      | 'RATE_LIMITED'
      | 'AUTH_ERROR'
      | 'UNAVAILABLE'
      | 'DOWNLOAD_REQUIRED'
      | 'TIMEOUT'
      | 'NETWORK_ERROR'
      | 'ABORTED'
      | 'INVALID_RESPONSE',
    message: string,
    public readonly transient: boolean = false,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface BaseProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly kind: 'translation' | 'dictionary';
  readonly locality: SourceLocality;
  readonly requiresApiKey: boolean;
  readonly supportedPairs: string[];
  readonly configSchema: ConfigFieldSchema[];
  supportsPair(sourceLang: ConcreteLang, targetLang: ConcreteLang): boolean;
  healthCheck(ctx: ProviderContext): Promise<ProviderHealth>;
}

export interface TranslationRequest {
  text: string;
  sourceLang: LangCode;
  targetLang: ConcreteLang;
  contextSentence?: string;
}

export interface TranslationProvider extends BaseProvider {
  readonly kind: 'translation';
  readonly locality: Exclude<SourceLocality, 'offline'>;
  readonly supportsStreaming: boolean;
  translate(req: TranslationRequest, ctx: ProviderContext): Promise<TranslationResult>;
}

export interface DictionaryRequest {
  word: string;
  candidates?: InflectionInfo[];
  sourceLang: ConcreteLang;
  targetLang: ConcreteLang;
  mode: 'bilingual' | 'monolingual';
}

export interface DictionaryProvider extends BaseProvider {
  readonly kind: 'dictionary';
  readonly enrichmentOnly?: boolean;
  lookup(req: DictionaryRequest, ctx: ProviderContext): Promise<DictionaryEntry[]>;
}
