import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  details: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      details: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = error.message || 'An unexpected application error occurred.';
    let details: string | null = null;

    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error.includes('permission') || parsed.error.includes('PERMISSION_DENIED')
          ? 'Firestore access or validation rule rejected this request.'
          : parsed.error;
        details = `${parsed.operationType ?? 'operation'} on ${parsed.path ?? 'firestore'} — ${parsed.error}`;
      }
    } catch {
      // Plain non-JSON error
    }

    return {
      hasError: true,
      message,
      details,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('TATA MM ErrorBoundary caught:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '', details: null });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
            <div className="px-6 py-4 bg-[#0B1220] text-white flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
              <div>
                <div className="font-display text-sm font-semibold">
                  TATA MM — Workspace Recovery
                </div>
                <div className="text-[11px] text-slate-400">
                  A runtime or database rule exception interrupted this view
                </div>
              </div>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm font-medium text-slate-900">{this.state.message}</p>
              {this.state.details && (
                <div className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3 break-all">
                  {this.state.details}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0070F2] hover:bg-[#085CAF] rounded-md transition-colors"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Reload TATA MM
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
