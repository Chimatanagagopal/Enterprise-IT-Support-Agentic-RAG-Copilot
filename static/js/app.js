const chat = document.getElementById('chat');
const form = document.getElementById('chatForm');
const question = document.getElementById('question');
const trace = document.getElementById('trace');
const sourceUsed = document.getElementById('sourceUsed');
const shell = document.querySelector('.shell');
const traceToggle = document.getElementById('traceToggle');
const mobileTraceToggle = document.getElementById('mobileTraceToggle');
const compactTraceLayout = window.matchMedia('(max-width: 1120px)');

function setTraceOpen(open) {
  if (compactTraceLayout.matches) {
    shell.classList.toggle('trace-open', open);
    mobileTraceToggle.setAttribute('aria-expanded', String(open));
    traceToggle.setAttribute('aria-expanded', String(open));
    traceToggle.setAttribute('aria-label', 'Close agent trace');
    traceToggle.title = 'Close agent trace';
    return;
  }

  shell.classList.toggle('trace-collapsed', !open);
  traceToggle.setAttribute('aria-expanded', String(open));
  traceToggle.setAttribute('aria-label', open ? 'Hide agent trace' : 'Show agent trace');
  traceToggle.title = open ? 'Hide agent trace' : 'Show agent trace';
}

traceToggle.addEventListener('click', () => {
  if (compactTraceLayout.matches) {
    setTraceOpen(false);
    return;
  }
  setTraceOpen(traceToggle.getAttribute('aria-expanded') !== 'true');
});

mobileTraceToggle.addEventListener('click', () => {
  setTraceOpen(mobileTraceToggle.getAttribute('aria-expanded') !== 'true');
});

compactTraceLayout.addEventListener('change', () => {
  shell.classList.remove('trace-open', 'trace-collapsed');
  mobileTraceToggle.setAttribute('aria-expanded', 'false');
  traceToggle.setAttribute('aria-expanded', 'true');
  traceToggle.setAttribute('aria-label', 'Hide agent trace');
  traceToggle.title = 'Hide agent trace';
});

function escapeHtml(s = '') {
  return s.replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
}

function renderMarkdown(s = '') {
  const lines = s.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    const olMatch = line.match(/^(\d+)\.\s+(.*)/);
    const ulMatch = line.match(/^[\*\-]\s+(.*)/);

    if (olMatch) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push('<li>' + inlineMarkdown(olMatch[2]) + '</li>');
      continue;
    }
    if (ulMatch) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push('<li>' + inlineMarkdown(ulMatch[1]) + '</li>');
      continue;
    }

    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }

    if (line.match(/^#{3}\s/)) {
      out.push('<h4>' + inlineMarkdown(line.replace(/^#{3}\s/, '')) + '</h4>');
    } else if (line.match(/^#{2}\s/)) {
      out.push('<h3>' + inlineMarkdown(line.replace(/^#{2}\s/, '')) + '</h3>');
    } else if (line.match(/^#\s/)) {
      out.push('<h2>' + inlineMarkdown(line.replace(/^#\s/, '')) + '</h2>');
    } else if (line.match(/^---+$/)) {
      out.push('<hr>');
    } else if (line.trim() === '') {
      out.push('<br>');
    } else {
      out.push('<p>' + inlineMarkdown(line) + '</p>');
    }
  }

  if (inUl) out.push('</ul>');
  if (inOl) out.push('</ol>');

  return out.join('');
}

function inlineMarkdown(s) {
  return escapeHtml(s)
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[(.+?)\]\((https?:\/\/[^\)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

function addMessage(role, text, source = '', citations = []) {
  const wrap = document.createElement('div');
  wrap.className = `message ${role}`;
  const citeHtml = citations.length
    ? `<div class="citations"><strong>Sources</strong><br>${citations.map(c =>
        c.url
          ? `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener">${escapeHtml(c.title)}</a>`
          : escapeHtml(c.title)
      ).join('<br>')}</div>`
    : '';
  const body = role === 'assistant' ? renderMarkdown(text) : '<p>' + escapeHtml(text) + '</p>';
  wrap.innerHTML = `<div class="avatar">AI</div><div class="bubble">${body}${source ? `<div class="answer-source">Source: ${escapeHtml(source)}</div>` : ''}${citeHtml}</div>`;
  chat.appendChild(wrap);
  chat.scrollTop = chat.scrollHeight;
}

function addThinkingMessage() {
  const message = document.createElement('div');
  message.className = 'message assistant thinking-message';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  message.innerHTML = `
    <div class="avatar" aria-hidden="true">AI</div>
    <div class="bubble thinking-bubble">
      <span>Thinking through your request</span>
      <span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>`;
  chat.appendChild(message);
  chat.scrollTop = chat.scrollHeight;
  return message;
}

function renderTrace(items = []) {
  trace.innerHTML = items.length
    ? items.map(x => `<div class="trace-item">${escapeHtml(x)}</div>`).join('')
    : '<div class="empty">No trace.</div>';
}

async function askAgent(q) {
  addMessage('user', q);
  question.value = '';
  const thinkingMessage = addThinkingMessage();
  renderTrace(['Running LangGraph workflow...']);
  sourceUsed.textContent = 'Running';
  const btn = form.querySelector('button');
  const btnLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Thinking…';
  form.setAttribute('aria-busy', 'true');
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Request failed');
    thinkingMessage.remove();
    addMessage('assistant', data.answer, data.source_used, data.citations || []);
    renderTrace(data.trace || []);
    sourceUsed.textContent = data.source_used;
  } catch (e) {
    thinkingMessage.remove();
    addMessage('assistant', `Error: ${e.message}`);
    renderTrace(['Request failed']);
    sourceUsed.textContent = 'Error';
  } finally {
    btn.disabled = false;
    btn.textContent = btnLabel;
    form.removeAttribute('aria-busy');
  }
}

form.addEventListener('submit', e => {
  e.preventDefault();
  const q = question.value.trim();
  if (q) askAgent(q);
});

document.querySelectorAll('.example').forEach(b =>
  b.addEventListener('click', () => askAgent(b.textContent.trim()))
);

const modal = document.getElementById('uploadModal');
document.getElementById('openUpload').onclick = () => modal.classList.remove('hidden');
document.getElementById('closeUpload').onclick = () => modal.classList.add('hidden');

document.getElementById('uploadBtn').onclick = async () => {
  const file = document.getElementById('fileInput').files[0];
  const key = document.getElementById('adminKey').value;
  const status = document.getElementById('uploadStatus');
  if (!file) { status.textContent = 'Choose a file first.'; return; }
  status.textContent = 'Indexing document...';
  const fd = new FormData();
  fd.append('file', file);
  try {
    const r = await fetch('/api/ingest', { method: 'POST', headers: { 'X-Admin-Key': key }, body: fd });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail || 'Upload failed');
    status.textContent = `Indexed ${d.file}: ${d.chunks} chunks.`;
  } catch (e) {
    status.textContent = `Error: ${e.message}`;
  }
};