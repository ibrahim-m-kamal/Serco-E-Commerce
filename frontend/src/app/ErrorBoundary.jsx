/**
 * Application-level Error Boundary (WP-F01).
 * Never exposes stack traces, secrets, or raw internal exception details.
 */
import { Component } from "react";

export class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // Intentionally suppress raw stack trace exposure in UI.
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="container py-5 text-center" role="alert">
          <h1 className="h3 mb-3">Something went wrong</h1>
          <p className="text-muted">An unexpected error occurred. Please reload the page.</p>
        </main>
      );
    }
    return this.props.children;
  }
}
