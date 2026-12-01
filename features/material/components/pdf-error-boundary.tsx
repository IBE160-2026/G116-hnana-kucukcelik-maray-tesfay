"use client";

import { Component, type ReactNode } from "react";

// Catches whatever the PDF page throws, so it can never take down the page
// the source view sits on (the Course page's error boundary showed "Noe gikk
// galt. Prøv igjen." instead of the whole Course page). react-pdf reports
// most failures through onLoadError/onRenderError, but not all: its Canvas
// calls pdf.js's page.render() synchronously in an effect and only catches
// the returned promise, so a synchronous throw (for example a TypeError from
// a browser API pdf.js uses without a check, seen in Chrome 138 on Android)
// escapes; and a failed next/dynamic import of the pdf.js chunk throws during
// render. Both land here, and onError puts the source view in its own error
// state ("Vi fikk ikke vist siden." with "Prøv igjen" and "Vis som tekst").

export class PdfErrorBoundary extends Component<
  {
    /** Called once when something below throws. */
    onError: () => void;
    /** Shown in place of the children until onError has taken effect. */
    fallback: ReactNode;
    children: ReactNode;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
