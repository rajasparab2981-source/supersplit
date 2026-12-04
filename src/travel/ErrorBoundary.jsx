import React from 'react';

/**
 * Catches a fault while drawing anything in the travel area, so it can never
 * blank the rest of the app. Shows a calm message and a way back.
 */
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error('Travel area failed to draw:', error, info?.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="empty" role="alert">
        <h3>This page hit a problem</h3>
        <p>Nothing was lost and the rest of SplitPro is working. Go back and try again; if it keeps happening, reload the app.</p>
        <div className="spacer-2" />
        <button type="button" className="btn btn-primary" onClick={() => { this.setState({ failed: false }); this.props.onBack?.(); }}>Go back</button>
      </div>
    );
  }
}
