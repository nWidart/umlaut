import { Component, type ReactNode } from 'react';

/** Keeps a failing part of the UI from taking the whole app (and the unsaved text) down. */
export class ErrorBoundary extends Component<{ onError(error: Error): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error(error);
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
