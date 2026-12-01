declare const __ENV: Record<string, string | undefined>;
declare const __VU: number;
declare const __ITER: number;
declare function open(filePath: string): string;

declare module 'k6' {
  export interface CheckMap<T> {
    [name: string]: (val: T) => boolean;
  }
  export function check<T>(val: T, sets: CheckMap<T>): boolean;
}

declare module 'k6/http' {
  export interface HttpResponse {
    status: number;
    body: string | ArrayBuffer | null;
  }
  export interface RequestParams {
    headers?: Record<string, string>;
  }
  export function get(url: string, params?: RequestParams): HttpResponse;
  export function post(url: string, body?: string | null, params?: RequestParams): HttpResponse;
  export function patch(url: string, body?: string | null, params?: RequestParams): HttpResponse;
  const http: {
    get: typeof get;
    post: typeof post;
    patch: typeof patch;
  };
  export default http;
}
