export { add, multiply, delay } from './index.js';

export interface HtmlPage {
  title: string;
  language: string;
  description: string;
  links: { url: string; label: string }[];
}

export interface Post {
  id: string;
  body: string;
  code: string[];
  author: string;
  score: string;
}

export type JsonNode =
  | { type: 'object'; members: { key: string; value: JsonNode }[] }
  | { type: 'array'; values: JsonNode[] }
  | { type: 'null' | 'boolean' | 'number' | 'string'; value: string };

export type StructuredPage =
  | (HtmlPage & {
      kind: 'article';
      lead: string[];
      sections: { level: number; heading: string; paragraphs: string[] }[];
    })
  | (HtmlPage & {
      kind: 'question';
      question: Post;
      answers: (Post & { accepted: boolean })[];
      tags: string[];
    })
  | (HtmlPage & { kind: 'page'; headings: string[]; text: string })
  | { kind: 'json' | 'yaml' | 'lino'; root: JsonNode }
  | { kind: 'xml' | 'soap'; root: XmlNode }
  | { kind: 'text'; text: string; warning?: string }
  | { kind: 'binary'; bytes: number };

export interface Page {
  source: {
    url: string;
    requestedUrl: string;
    contentType: string;
    encoding: 'text' | 'base64';
    captureMethod?: 'browser';
  };
  raw: string;
  structured: StructuredPage;
  document: PageDocument;
  notation: string;
}

export declare function convertPage(
  raw: string,
  options: {
    url: string | URL;
    requestedUrl?: string | URL;
    contentType?: string;
  }
): Page;

export interface XmlNode {
  name: string;
  namespace: string;
  attributes: { name: string; value: string }[];
  children: (XmlNode | { text: string })[];
}

export interface ApiRequest {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  contentType?: string;
  body?: string;
  params?: Record<string, string>;
  action?: string;
}

export interface Operation extends ApiRequest {
  method: NonNullable<ApiRequest['method']>;
  protocol:
    | 'lino'
    | 'rest'
    | 'soap'
    | 'graphql'
    | 'openapi'
    | 'form'
    | 'alternate'
    | 'description'
    | 'wsdl';
  name?: string;
  graphType?: string;
  parameters?: { name: string; in: string; required: boolean }[];
}

export interface PageDocument {
  initial?: { source: Page['source']; raw: string };
  images?: { url: string; alt: string }[];
  tables?: { caption: string; rows: string[][] }[];
  operations: Operation[];
  questions: { title: string; answers: string[]; evidence: string }[];
}

export interface FetchOptions {
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  browser?: 'auto' | 'never' | 'always';
  allowedOrigins?: string[];
  trace?: (stage: 'browser' | 'direct') => void;
  render?: (
    url: string,
    options: {
      signal: AbortSignal;
      maxBytes: number;
      timeoutMs: number;
      allowedOrigins?: string[];
    }
  ) => Promise<{ raw: string; url?: string }>;
}

export type View = 'page' | 'api' | 'schema' | 'questions' | 'openapi';
export type Format = 'lino' | 'json' | 'xml' | 'yaml';
export type Schema = Record<string, unknown>;
export interface ApiDescription {
  lino_api: string;
  info: { title: string; version: string };
  routes: { path: string; methods: string[]; summary: string }[];
  media_types: string[];
}
export interface PageApi extends ApiDescription {
  source: Page['source'];
  operations: Operation[];
  questions: PageDocument['questions'];
  schema: Schema;
}
export interface OpenApi {
  openapi: string;
  info: ApiDescription['info'];
  paths: Record<string, Record<string, unknown>>;
  'x-operations'?: Operation[];
  'x-questions'?: PageDocument['questions'];
}

export declare function fetchPage(
  url: string | URL,
  options?: FetchOptions
): Promise<Page>;
export declare function invokeApi(
  request: ApiRequest,
  options?: FetchOptions
): Promise<{ status: number; method: Operation['method']; page: Page }>;
export declare function describeApi(): ApiDescription;
export declare function describeApi(page: Page): PageApi;
export declare function generateSchema(page: Page): Schema;
export declare function generateOpenApi(page?: Page): OpenApi;
export declare function formatView(value: object, format?: Format): string;
export declare function pageView(page: Page, view?: 'page'): Page;
export declare function pageView(page: Page, view: 'api'): PageApi;
export declare function pageView(page: Page, view: 'openapi'): OpenApi;
export declare function pageView(
  page: Page,
  view: 'questions'
): { source: Page['source']; questions: PageDocument['questions'] };
export declare function pageView(page: Page, view: 'schema'): Schema;
export declare function pageView(page: Page, view: View): object;
export declare function createService(
  options?: FetchOptions
): import('node:http').Server;
