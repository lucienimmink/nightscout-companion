import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { preferences, type Preferences } from './preferences.ts';
import { store, type AppState } from './store.ts';

/** Re-renders the host on store changes. */
export class StoreController implements ReactiveController {
  private host: ReactiveControllerHost;
  private unsubscribe: (() => void) | undefined;
  value: AppState = store.get();

  constructor(host: ReactiveControllerHost) {
    this.host = host;
    host.addController(this);
  }
  hostConnected(): void {
    this.value = store.get();
    this.unsubscribe = store.subscribe((s) => {
      this.value = s;
      this.host.requestUpdate();
    });
  }
  hostDisconnected(): void {
    this.unsubscribe?.();
  }
}

export class PreferencesController implements ReactiveController {
  private host: ReactiveControllerHost;
  private unsubscribe: (() => void) | undefined;
  value: Preferences = preferences.get();

  constructor(host: ReactiveControllerHost) {
    this.host = host;
    host.addController(this);
  }
  hostConnected(): void {
    this.value = preferences.get();
    this.unsubscribe = preferences.subscribe((p) => {
      this.value = p;
      this.host.requestUpdate();
    });
  }
  hostDisconnected(): void {
    this.unsubscribe?.();
  }
}
