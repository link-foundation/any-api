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
  | { kind: 'json'; root: JsonNode }
  | { kind: 'text'; text: string; warning?: string }
  | { kind: 'binary'; bytes: number };

export interface Page {
  source: {
    url: string;
    requestedUrl: string;
    contentType: string;
    encoding: 'text' | 'base64';
  };
  raw: string;
  structured: StructuredPage;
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

export declare function fetchPage(
  url: string | URL,
  options?: {
    fetch?: typeof globalThis.fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
    maxBytes?: number;
  }
): Promise<Page>;
