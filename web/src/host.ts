// Where the diagram text comes from and goes to. In the browser it is the sample diagram and
// nothing is saved; the desktop app (Tauri) opens, saves and watches files. The Tauri host is
// loaded only inside the desktop app, so the browser build never runs Tauri code.
import sample from '../../fixtures/library.puml?raw';

/** A document to show. A new `id` means another file was loaded: the workspace starts over. */
export interface HostDocument {
  id: number;
  text: string;
}

/** What the host may do with the mounted workspace. */
export interface HostWorkspace {
  getText(): string;
  /** Replaces the whole text as one undoable edit. */
  replaceText(text: string): void;
}

export interface Host {
  document(): HostDocument;
  /** Calls `onLoad` whenever `document()` changes; returns the unsubscribe. */
  subscribe(onLoad: () => void): () => void;
  /** Called by the workspace once its editor exists; returns the cleanup. */
  connect(workspace: HostWorkspace): () => void;
  /** Called on every text change. */
  textChanged(text: string): void;
}

const sampleDocument: HostDocument = { id: 0, text: sample };

export const browserHost: Host = {
  document: () => sampleDocument,
  subscribe: () => () => {},
  connect: () => () => {},
  textChanged: () => {},
};

export async function createHost(): Promise<Host> {
  if ('__TAURI_INTERNALS__' in window) {
    const { createTauriHost } = await import('./tauriHost');
    return createTauriHost();
  }
  return browserHost;
}
