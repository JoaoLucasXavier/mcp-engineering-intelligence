// Logger test doubles: one that records calls, one that captures Pino's JSON output.
import { Writable } from 'node:stream';
import type { Logger } from '../../src/application/ports.js';

export interface LogEntry {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  context: Record<string, unknown>;
}

export class MemoryLogger implements Logger {
  readonly entries: LogEntry[] = [];
  debug = (message: string, context: Record<string, unknown> = {}) => {
    this.entries.push({ level: 'debug', message, context });
  };
  info = (message: string, context: Record<string, unknown> = {}) => {
    this.entries.push({ level: 'info', message, context });
  };
  warn = (message: string, context: Record<string, unknown> = {}) => {
    this.entries.push({ level: 'warn', message, context });
  };
  error = (message: string, context: Record<string, unknown> = {}) => {
    this.entries.push({ level: 'error', message, context });
  };
}

/** A writable stream that keeps every JSON line Pino writes. */
export function captureStream(): { stream: Writable; lines: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  const lines = () =>
    chunks
      .join('')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { stream, lines };
}
