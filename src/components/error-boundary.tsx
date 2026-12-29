"use client";

import { Component, ReactNode } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("ErrorBoundary caught:", error, info.componentStack);
  }

  retry = () => {
    // React keeps a failed lazy import for good, so only a new page can load it
    if (this.state.error?.name === "ChunkLoadError") window.location.reload();
    else this.setState({ hasError: false, error: undefined });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <ErrorBoundaryFallback onRetry={this.retry} />
      );
    }

    return this.props.children;
  }
}

function ErrorBoundaryFallback({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center p-8 text-text-secondary">
      <h2 className="font-serif text-xl font-semibold tracking-tight text-text mb-2">
        {t("Something went wrong")}
      </h2>
      <p className="text-sm text-text-tertiary mb-4">
        {t("Something unexpected happened. Please try again.")}
      </p>
      <button
        onClick={onRetry}
        className="px-4 py-2 text-sm bg-action text-on-action rounded-radius-md hover:bg-action-hover transition-colors"
      >
        {t("Try again")}
      </button>
    </div>
  );
}
