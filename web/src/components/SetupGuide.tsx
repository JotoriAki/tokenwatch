import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

interface SetupGuideProps {
  bindUrl: string;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore
    }
  };
  return (
    <button className="btn" onClick={handleCopy}>
      {copied ? <Check size={13} color="var(--emerald)" /> : <Copy size={13} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export function SetupGuide({ bindUrl }: SetupGuideProps) {
  const [shell, setShell] = useState<'bash' | 'powershell'>('bash');

  const envSnippet =
    shell === 'bash'
      ? `export OPENAI_BASE_URL="${bindUrl}/openai/v1"
export ANTHROPIC_BASE_URL="${bindUrl}/anthropic"
export GEMINI_BASE_URL="${bindUrl}/gemini"`
      : `$env:OPENAI_BASE_URL="${bindUrl}/openai/v1"
$env:ANTHROPIC_BASE_URL="${bindUrl}/anthropic"
$env:GEMINI_BASE_URL="${bindUrl}/gemini"`;

  const claudeCodeSnippet = `# macOS / Linux / Git Bash
ANTHROPIC_BASE_URL="${bindUrl}/anthropic" claude

# PowerShell
$env:ANTHROPIC_BASE_URL="${bindUrl}/anthropic"; claude`;

  const openaiNodeSnippet = `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: "${bindUrl}/openai/v1",
  defaultHeaders: {
    "X-TokenWatch-Session": "feature-auth-refactor",
    "X-TokenWatch-Project": "my-app",
  },
});`;

  const openaiPythonSnippet = `from openai import OpenAI
import os

client = OpenAI(
    api_key=os.environ["OPENAI_API_KEY"],
    base_url="${bindUrl}/openai/v1",
    default_headers={
        "X-TokenWatch-Session": "research-agent",
        "X-TokenWatch-Project": "my-app",
    },
)`;

  const geminiCurlSnippet = `curl "${bindUrl}/gemini/v1beta/models/gemini-2.5-flash:generateContent" \\
  -H "Content-Type: application/json" \\
  -H "x-goog-api-key: $GEMINI_API_KEY" \\
  -H "X-TokenWatch-Session: gemini-cli" \\
  -d '{"contents":[{"parts":[{"text":"Summarize this diff"}]}]}'`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">Drop-in Environment Variables</div>
            <div className="panel-subtitle">
              Your API keys are forwarded untouched to upstream providers and never written to disk.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`btn ${shell === 'bash' ? 'btn-primary' : ''}`}
              onClick={() => setShell('bash')}
            >
              Bash / Zsh
            </button>
            <button
              className={`btn ${shell === 'powershell' ? 'btn-primary' : ''}`}
              onClick={() => setShell('powershell')}
            >
              PowerShell
            </button>
            <CopyButton text={envSnippet} />
          </div>
        </div>
        <div className="panel-body">
          <pre className="code-block">{envSnippet}</pre>
        </div>
      </div>

      <div className="setup-grid">
        <div className="snippet-card">
          <div className="snippet-head">
            <span className="panel-title">Claude Code / Anthropic SDK</span>
            <CopyButton text={claudeCodeSnippet} />
          </div>
          <div className="snippet-body">
            <pre className="code-block">{claudeCodeSnippet}</pre>
          </div>
        </div>

        <div className="snippet-card">
          <div className="snippet-head">
            <span className="panel-title">OpenAI Node.js / TypeScript SDK</span>
            <CopyButton text={openaiNodeSnippet} />
          </div>
          <div className="snippet-body">
            <pre className="code-block">{openaiNodeSnippet}</pre>
          </div>
        </div>

        <div className="snippet-card">
          <div className="snippet-head">
            <span className="panel-title">OpenAI Python SDK</span>
            <CopyButton text={openaiPythonSnippet} />
          </div>
          <div className="snippet-body">
            <pre className="code-block">{openaiPythonSnippet}</pre>
          </div>
        </div>

        <div className="snippet-card">
          <div className="snippet-head">
            <span className="panel-title">Google Gemini REST API</span>
            <CopyButton text={geminiCurlSnippet} />
          </div>
          <div className="snippet-body">
            <pre className="code-block">{geminiCurlSnippet}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}
