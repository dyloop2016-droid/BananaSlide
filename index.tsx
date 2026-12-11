import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

class ErrorBoundary extends React.Component {
  props: any;
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('页面渲染异常:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: 'Inter, sans-serif' }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>页面出现异常</h2>
          <p style={{ fontSize: 13, color: '#64748b', marginBottom: 16 }}>{this.state.error.message}</p>
          <button
            onClick={() => window.location.reload()}
            style={{ padding: '6px 14px', borderRadius: 6, background: '#0f172a', color: '#fff', fontSize: 13 }}
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);