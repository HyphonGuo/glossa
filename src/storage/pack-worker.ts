import type { OfflinePackId, PackRecord } from './db';
import { getDb } from './db';
import { DictionaryPackManager } from './pack-manager';

export type PackWorkerPayload =
  | { type: 'STATUS' }
  | { type: 'DOWNLOAD'; packId: OfflinePackId }
  | { type: 'CANCEL'; packId: string }
  | { type: 'DELETE'; packId: string }
  | { type: 'TOGGLE'; packId: string; enabled: boolean }
  | { type: 'IMPORT'; filename: string; bytes: ArrayBuffer };

export type PackWorkerRequest = PackWorkerPayload & { requestId: string };

export type PackWorkerEvent =
  | { type: 'PROGRESS'; pack: PackRecord }
  | { type: 'DONE'; requestId: string; payload?: unknown }
  | { type: 'ERROR'; requestId: string; message: string };

const manager = new DictionaryPackManager(getDb, (pack) => {
  self.postMessage({ type: 'PROGRESS', pack } satisfies PackWorkerEvent);
});

self.addEventListener('message', (evt: MessageEvent<PackWorkerRequest>) => {
  const msg = evt.data;
  if (!msg) return;

  void (async () => {
    try {
      switch (msg.type) {
        case 'STATUS': {
          const res = await manager.getStatus();
          self.postMessage({ type: 'DONE', requestId: msg.requestId, payload: res } satisfies PackWorkerEvent);
          break;
        }
        case 'DOWNLOAD': {
          const pack = await manager.downloadPack(msg.packId);
          self.postMessage({ type: 'DONE', requestId: msg.requestId, payload: pack } satisfies PackWorkerEvent);
          break;
        }
        case 'CANCEL': {
          manager.cancelDownload(msg.packId);
          self.postMessage({ type: 'DONE', requestId: msg.requestId } satisfies PackWorkerEvent);
          break;
        }
        case 'DELETE': {
          await manager.deletePack(msg.packId);
          self.postMessage({ type: 'DONE', requestId: msg.requestId } satisfies PackWorkerEvent);
          break;
        }
        case 'TOGGLE': {
          await manager.setPackEnabled(msg.packId, msg.enabled);
          self.postMessage({ type: 'DONE', requestId: msg.requestId } satisfies PackWorkerEvent);
          break;
        }
        case 'IMPORT': {
          const pack = await manager.importCustomArchive(new Uint8Array(msg.bytes), msg.filename);
          self.postMessage({ type: 'DONE', requestId: msg.requestId, payload: pack } satisfies PackWorkerEvent);
          break;
        }
      }
    } catch (err) {
      self.postMessage({
        type: 'ERROR',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
      } satisfies PackWorkerEvent);
    }
  })();
});
