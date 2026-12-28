import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ApiAccessMode,
  ApiProtocol,
  BaseEngineId,
  ChatAttachment,
  ChatMessageMedia,
  ChatMessageRecord,
  ConversationDetail,
  ConversationSummary,
  CreatedGatewayApiKey,
  CustomModel,
  CustomModelInput,
  DocumentChunkRecord,
  EngineMode,
  GatewayApiKey,
  GatewaySettings,
  KnowledgeDocument,
  MediaArtStyle,
  MediaAspectRatio,
  MediaGenerationRecord,
  ReasoningLevel,
  RequestLog,
  ResponseFormat,
  RetrievedChunk,
  SceneBlueprint,
  UsageAnalytics,
  WebCitation,
} from '../types';
import { generateGatewayApiKey, hashApiKey, verifyApiKeyHash } from './auth';
import { chunkText, type IndexedChunkCandidate, normalizeThinkingLevel } from './rag';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'axiom.db');

let dbInstance: Database.Database | null = null;

function ensureDb(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      model_slug TEXT NOT NULL DEFAULT 'axiom-1-pro',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      thinking_text TEXT NOT NULL DEFAULT '',
      thinking_duration_ms INTEGER,
      citations_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      retrieved_chunks_json TEXT NOT NULL DEFAULT '[]',
      model_slug TEXT,
      executed_engine TEXT,
      fallback_notice TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS custom_models (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      base_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
      system_instruction TEXT NOT NULL DEFAULT '',
      thinking_level TEXT NOT NULL DEFAULT 'MEDIUM',
      response_format TEXT NOT NULL DEFAULT 'text',
      enable_search_grounding INTEGER NOT NULL DEFAULT 0,
      rag_top_k INTEGER NOT NULL DEFAULT 3,
      rag_min_score REAL NOT NULL DEFAULT 0.15,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'paste',
      filename TEXT NOT NULL DEFAULT '',
      collection_name TEXT NOT NULL DEFAULT 'General',
      char_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      embedding_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      char_count INTEGER NOT NULL,
      embedding_json TEXT,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS model_documents (
      model_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      PRIMARY KEY (model_id, document_id),
      FOREIGN KEY (model_id) REFERENCES custom_models(id) ON DELETE CASCADE,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      allowed_model_slugs_json TEXT,
      revoked_at TEXT,
      last_used_at TEXT,
      request_count INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_logs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      protocol TEXT NOT NULL DEFAULT 'openai',
      endpoint TEXT NOT NULL,
      model_slug TEXT NOT NULL,
      api_key_name TEXT,
      status_code INTEGER NOT NULL,
      latency_ms INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      prompt_preview TEXT NOT NULL DEFAULT '',
      request_payload TEXT NOT NULL DEFAULT '{}',
      response_payload TEXT NOT NULL DEFAULT '{}',
      retrieved_chunks_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gateway_settings (
      id TEXT PRIMARY KEY,
      api_access_mode TEXT NOT NULL DEFAULT 'open',
      default_engine_mode TEXT NOT NULL DEFAULT 'cloud',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_generations (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      prompt TEXT NOT NULL,
      style TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL,
      duration_sec INTEGER NOT NULL DEFAULT 5,
      seed INTEGER NOT NULL,
      engine TEXT NOT NULL DEFAULT 'local',
      blueprint_json TEXT NOT NULL,
      image_data_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_chunks_document ON document_chunks(document_id);
    CREATE INDEX IF NOT EXISTS idx_logs_created ON request_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_model ON request_logs(model_slug);
    CREATE INDEX IF NOT EXISTS idx_logs_protocol ON request_logs(protocol);
    CREATE INDEX IF NOT EXISTS idx_media_created ON media_generations(created_at DESC);
  `);

  // Safe additive migrations for existing SQLite databases
  const msgCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
  const colNames = new Set(msgCols.map((c) => c.name));
  if (!colNames.has('executed_engine')) {
    db.exec('ALTER TABLE messages ADD COLUMN executed_engine TEXT');
  }
  if (!colNames.has('fallback_notice')) {
    db.exec('ALTER TABLE messages ADD COLUMN fallback_notice TEXT');
  }
  if (!colNames.has('media_json')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_json TEXT');
  }

  const modelCols = db.prepare('PRAGMA table_info(custom_models)').all() as Array<{ name: string }>;
  const modelColNames = new Set(modelCols.map((c) => c.name));
  if (!modelColNames.has('require_api_key')) {
    db.exec('ALTER TABLE custom_models ADD COLUMN require_api_key INTEGER NOT NULL DEFAULT 0');
  }

  // Ensure default keyless-first gateway settings row exists
  const existingSettings = db
    .prepare('SELECT id FROM gateway_settings WHERE id = ?')
    .get('default') as { id: string } | undefined;
  if (!existingSettings) {
    db.prepare(
      `INSERT INTO gateway_settings (id, api_access_mode, default_engine_mode, updated_at)
       VALUES ('default', 'open', 'cloud', ?)`
    ).run(new Date().toISOString());
  }

  dbInstance = db;
  seedInitialDataIfEmpty(db);
  return db;
}

function seedInitialDataIfEmpty(db: Database.Database): void {
  const existingModels = db.prepare('SELECT COUNT(*) as count FROM custom_models').get() as {
    count: number;
  };
  if (existingModels.count > 0) {
    return;
  }

  const now = new Date();
  const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

  const doc1Id = 'doc-axiom-api-spec';
  const doc1Content = [
    '# Axiom Cloud Platform & API Guidelines',
    '',
    '## Rate Limits & Quotas',
    'Standard API keys allow 600 requests per minute with a burst ceiling of 100 requests per 10 seconds. Enterprise gateway keys allow 2,400 requests per minute across all regions. When a quota is exceeded, the gateway returns HTTP 429 with a Retry-After header in seconds.',
    '',
    '## Multi-Protocol Authentication',
    'Axiom accepts the same scoped API key across three wire protocols: Authorization: Bearer <key> for OpenAI/DeepSeek (/v1/chat/completions), x-api-key: <key> for Anthropic Claude (/v1/messages), and x-goog-api-key: <key> for Gemini REST (/v1/models/:model:generateContent). Revoking a key applies immediately.',
    '',
    '## Incident Response SLAs',
    'Severity 1 (complete gateway outage or authentication failure) carries a 15-minute initial response target and 30-minute status cadence. Severity 2 (elevated p95 latency above 2.5 seconds) carries a 1-hour response target. Severity 3 (documentation or dashboard issue) is triaged within 1 business day.',
  ].join('\n');

  const doc2Id = 'doc-release-style-guide';
  const doc2Content = [
    '# Product Release Notes Style Guide',
    '',
    '## Structure & Tone',
    'Every release summary starts with a single-sentence customer impact headline, followed by three concise sections: New Capabilities, Improvements, and Fixes. Write in active voice and focus on observable user outcomes.',
    '',
    '## Formatting Conventions',
    'Lead each bullet with a bold feature name followed by a plain-language explanation under 25 words. Highlight breaking API changes in an explicit Migration Note section at the top with a before-and-after snippet.',
  ].join('\n');

  const sampleArtifactHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 0; padding: 24px; background: #FAFAFB; color: #0F172A; }
  .card { background: #fff; border: 1px solid #E4E7EC; border-radius: 10px; padding: 20px; max-width: 520px; margin: 0 auto; }
  h2 { margin: 0 0 4px; font-size: 16px; }
  p { margin: 0 0 16px; font-size: 13px; color: #64748B; }
  .row { display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-top: 1px solid #E4E7EC; font-size: 13px; }
  .bar-bg { flex: 1; height: 8px; background: #F1F5F9; border-radius: 4px; margin: 0 12px; overflow: hidden; }
  .bar { height: 100%; background: #1D4ED8; border-radius: 4px; transition: width 240ms ease; }
  .mono { font-family: ui-monospace, monospace; font-size: 12px; font-variant-numeric: tabular-nums; }
  button { margin-top: 14px; background: #1D4ED8; color: #fff; border: 0; padding: 8px 14px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; }
  button:hover { background: #1E40AF; }
</style>
</head>
<body>
  <div class="card">
    <h2>API Latency Benchmark</h2>
    <p>Interactive comparison of streaming time-to-first-token across Axiom model tiers.</p>
    <div class="row"><span>axiom-1-fast</span><div class="bar-bg"><div id="b1" class="bar" style="width: 24%"></div></div><span id="v1" class="mono">240 ms</span></div>
    <div class="row"><span>axiom-1-pro</span><div class="bar-bg"><div id="b2" class="bar" style="width: 52%"></div></div><span id="v2" class="mono">520 ms</span></div>
    <div class="row"><span>axiom-1-reasoner</span><div class="bar-bg"><div id="b3" class="bar" style="width: 84%"></div></div><span id="v3" class="mono">840 ms</span></div>
    <button onclick="simulate()">Simulate New Load Sample</button>
  </div>
  <script>
    function simulate() {
      const vals = [180 + Math.round(Math.random()*120), 420 + Math.round(Math.random()*190), 720 + Math.round(Math.random()*240)];
      vals.forEach((v, i) => {
        document.getElementById('v' + (i+1)).textContent = v + ' ms';
        document.getElementById('b' + (i+1)).style.width = Math.min(100, Math.round(v / 10)) + '%';
      });
    }
  </script>
</body>
</html>`;

  const tx = db.transaction(() => {
    const insertDoc = db.prepare(`
      INSERT INTO documents (id, title, source_type, filename, collection_name, char_count, chunk_count, embedding_model, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertChunk = db.prepare(`
      INSERT INTO document_chunks (id, document_id, chunk_index, content, char_count, embedding_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const d of [
      {
        id: doc1Id,
        title: 'Axiom API & SLA Handbook',
        filename: 'axiom-api-sla-handbook.md',
        collection: 'Platform Docs',
        content: doc1Content,
        createdAt: minsAgo(140),
      },
      {
        id: doc2Id,
        title: 'Release Notes Style Guide',
        filename: 'release-notes-style-guide.md',
        collection: 'Product Standards',
        content: doc2Content,
        createdAt: minsAgo(95),
      },
    ]) {
      const chunks = chunkText(d.content, { chunkSize: 520, overlap: 80 });
      insertDoc.run(
        d.id,
        d.title,
        'seed',
        d.filename,
        d.collection,
        d.content.length,
        chunks.length,
        null,
        d.createdAt,
        d.createdAt
      );
      for (const ch of chunks) {
        insertChunk.run(
          `${d.id}-ch-${ch.chunkIndex}`,
          d.id,
          ch.chunkIndex,
          ch.content,
          ch.charCount,
          null
        );
      }
    }

    const insertModel = db.prepare(`
      INSERT INTO custom_models (
        id, slug, name, description, base_model, system_instruction,
        thinking_level, response_format, enable_search_grounding,
        rag_top_k, rag_min_score, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const linkDoc = db.prepare(
      'INSERT INTO model_documents (model_id, document_id) VALUES (?, ?)'
    );

    insertModel.run(
      'mdl-docs-concierge',
      'docs-concierge',
      'Technical Docs Concierge',
      'Answers API quota, authentication, and SLA questions grounded in your platform handbook.',
      'gemini-4-hydrogen',
      'You are the Technical Docs Concierge. Answer engineering questions concisely using the attached handbook. Always cite specific limits, HTTP status codes, and SLA timeframes.',
      'MEDIUM',
      'text',
      0,
      3,
      0.12,
      minsAgo(130),
      minsAgo(18)
    );
    linkDoc.run('mdl-docs-concierge', doc1Id);

    insertModel.run(
      'mdl-incident-triage',
      'incident-triage-json',
      'Incident Triage Classifier',
      'Classifies outage reports into structured JSON with severity, SLA target, and next steps.',
      'gemini-3.1-flash-lite',
      'You are an automated SRE incident triage engine. Classify the incident report into a JSON object with keys: severity ("SEV-1" | "SEV-2" | "SEV-3"), responseTarget, suspectedComponent, customerImpact, and recommendedActions (string array). Follow the SLA definitions in the attached handbook.',
      'LOW',
      'json',
      0,
      3,
      0.12,
      minsAgo(60),
      minsAgo(7)
    );
    linkDoc.run('mdl-incident-triage', doc1Id);

    // Seed starter pinned conversation showing Reasoning, Web Citations, and Interactive HTML Artifact
    const convId = 'conv-welcome-axiom';
    db.prepare(
      `INSERT INTO conversations (id, title, model_slug, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(convId, 'Interactive API Latency Benchmark', 'axiom-1-pro', 1, minsAgo(35), minsAgo(34));

    const insertMsg = db.prepare(`
      INSERT INTO messages (
        id, conversation_id, role, content, thinking_text, thinking_duration_ms,
        citations_json, attachments_json, retrieved_chunks_json, model_slug,
        input_tokens, output_tokens, latency_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertMsg.run(
      'msg-seed-u1',
      convId,
      'user',
      'Compare Axiom model tiers for API latency and build a clean interactive HTML benchmark widget I can preview.',
      '',
      null,
      '[]',
      '[]',
      '[]',
      'axiom-1-pro',
      0,
      0,
      null,
      minsAgo(35)
    );

    insertMsg.run(
      'msg-seed-a1',
      convId,
      'assistant',
      [
        'Here is a concise comparison of Axiom model tiers along with a self-contained HTML widget you can preview right beside this chat.',
        '',
        '| Tier | Best For | Typical TTFT | API Compatibility |',
        '| --- | --- | --- | --- |',
        '| `axiom-1-fast` | High-throughput chat, classification, autocomplete | ~240 ms | OpenAI, Claude, Gemini |',
        '| `axiom-1-pro` | Multimodal analysis, RAG, coding, web research | ~520 ms | OpenAI, Claude, Gemini |',
        '| `axiom-1-reasoner` | Deep step-by-step proofs, system design, debugging | ~840 ms | OpenAI, Claude, Gemini |',
        '',
        'Click **Preview Artifact** on the HTML block below to run the interactive latency visualizer live:',
        '',
        '```html',
        sampleArtifactHtml,
        '```',
      ].join('\n'),
      '1. Compare the three built-in Axiom tiers (fast, pro, reasoner) across latency and ideal workloads.\n2. Format the comparison cleanly as a Markdown table.\n3. Author a minimal, self-contained HTML/JS latency benchmark widget using clean light typography so the user can open it in the sandboxed Artifact Canvas.',
      1840,
      JSON.stringify([
        {
          title: 'OpenAI Chat Completions Wire Reference',
          uri: 'https://platform.openai.com/docs/api-reference/chat',
          domain: 'platform.openai.com',
        },
        {
          title: 'Anthropic Messages API Overview',
          uri: 'https://docs.anthropic.com/en/api/messages',
          domain: 'docs.anthropic.com',
        },
      ]),
      '[]',
      '[]',
      'axiom-1-pro',
      48,
      362,
      1920,
      minsAgo(34)
    );

    // Seed sample multi-protocol request logs for realistic Overview analytics
    const insertLog = db.prepare(`
      INSERT INTO request_logs (
        id, source, protocol, endpoint, model_slug, api_key_name, status_code,
        latency_ms, input_tokens, output_tokens, total_tokens,
        prompt_preview, request_payload, response_payload,
        retrieved_chunks_json, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertLog.run(
      'log-seed-chat',
      'chat',
      'chat',
      '/api/chat/stream',
      'axiom-1-pro',
      null,
      200,
      1920,
      48,
      362,
      410,
      'Compare Axiom model tiers for API latency and build a clean interactive HTML benchmark widget.',
      JSON.stringify({ modelSlug: 'axiom-1-pro', prompt: 'Compare Axiom model tiers...' }, null, 2),
      JSON.stringify({ outputTokens: 362, citations: 2 }, null, 2),
      '[]',
      null,
      minsAgo(34)
    );

    insertLog.run(
      'log-seed-openai',
      'gateway',
      'openai',
      '/v1/chat/completions',
      'axiom-1-reasoner',
      'Production Backend',
      200,
      1180,
      92,
      245,
      337,
      'Design a deterministic rate limiter using sliding window counters.',
      JSON.stringify(
        {
          model: 'axiom-1-reasoner',
          messages: [{ role: 'user', content: 'Design a deterministic rate limiter using sliding window counters.' }],
        },
        null,
        2
      ),
      JSON.stringify(
        {
          object: 'chat.completion',
          model: 'axiom-1-reasoner',
          usage: { prompt_tokens: 92, completion_tokens: 245, total_tokens: 337 },
        },
        null,
        2
      ),
      '[]',
      null,
      minsAgo(21)
    );

    insertLog.run(
      'log-seed-claude',
      'gateway',
      'claude',
      '/v1/messages',
      'docs-concierge',
      'Docs Copilot Key',
      200,
      684,
      164,
      128,
      292,
      'What headers are accepted across OpenAI, Claude, and Gemini routes?',
      JSON.stringify(
        {
          model: 'docs-concierge',
          max_tokens: 1024,
          messages: [{ role: 'user', content: 'What headers are accepted across OpenAI, Claude, and Gemini routes?' }],
        },
        null,
        2
      ),
      JSON.stringify(
        {
          type: 'message',
          model: 'docs-concierge',
          usage: { input_tokens: 164, output_tokens: 128 },
        },
        null,
        2
      ),
      '[]',
      null,
      minsAgo(14)
    );

    insertLog.run(
      'log-seed-gemini',
      'gateway',
      'gemini',
      '/v1/models/axiom-1-fast:generateContent',
      'axiom-1-fast',
      'Mobile Client Key',
      200,
      312,
      34,
      86,
      120,
      'Summarize today’s release checklist in 3 concise bullets.',
      JSON.stringify(
        {
          contents: [{ role: 'user', parts: [{ text: 'Summarize today’s release checklist in 3 concise bullets.' }] }],
        },
        null,
        2
      ),
      JSON.stringify(
        {
          modelVersion: 'axiom-1-fast',
          usageMetadata: { promptTokenCount: 34, candidatesTokenCount: 86, totalTokenCount: 120 },
        },
        null,
        2
      ),
      '[]',
      null,
      minsAgo(6)
    );
  });

  tx();
}

// --- Conversations & Messages ---

interface ConversationRow {
  id: string;
  title: string;
  model_slug: string;
  pinned: number;
  message_count: number;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  thinking_text: string;
  thinking_duration_ms: number | null;
  citations_json: string;
  attachments_json: string;
  retrieved_chunks_json: string;
  model_slug: string | null;
  executed_engine: string | null;
  fallback_notice: string | null;
  media_json?: string | null;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number | null;
  created_at: string;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function hydrateMessage(row: MessageRow): ChatMessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content,
    thinkingText: row.thinking_text || '',
    thinkingDurationMs: row.thinking_duration_ms,
    citations: safeParseJson<WebCitation[]>(row.citations_json, []),
    attachments: safeParseJson<ChatMessageRecord['attachments']>(row.attachments_json, []),
    retrievedChunks: safeParseJson<RetrievedChunk[]>(row.retrieved_chunks_json, []),
    media: row.media_json ? safeParseJson<ChatMessageMedia | null>(row.media_json, null) : null,
    modelSlug: row.model_slug,
    executedEngine: (row.executed_engine as BaseEngineId | null) ?? null,
    fallbackNotice: row.fallback_notice ?? null,
    inputTokens: row.input_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    latencyMs: row.latency_ms,
    createdAt: row.created_at,
  };
}

export function listConversations(search?: string): ConversationSummary[] {
  const db = ensureDb();
  let rows: ConversationRow[];
  if (search && search.trim()) {
    const pattern = `%${search.trim()}%`;
    rows = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         WHERE c.title LIKE ?
            OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ?)
         ORDER BY c.pinned DESC, c.updated_at DESC
         LIMIT 100`
      )
      .all(pattern, pattern) as ConversationRow[];
  } else {
    rows = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         ORDER BY c.pinned DESC, c.updated_at DESC
         LIMIT 100`
      )
      .all() as ConversationRow[];
  }

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    modelSlug: r.model_slug,
    pinned: Boolean(r.pinned),
    messageCount: r.message_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getConversationById(id: string): ConversationDetail | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       WHERE c.id = ?`
    )
    .get(id) as ConversationRow | undefined;

  if (!row) return null;

  const msgRows = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(id) as MessageRow[];

  return {
    id: row.id,
    title: row.title,
    modelSlug: row.model_slug,
    pinned: Boolean(row.pinned),
    messageCount: row.message_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messages: msgRows.map(hydrateMessage),
  };
}

export function createConversation(params: {
  title?: string;
  modelSlug?: string;
}): ConversationSummary {
  const db = ensureDb();
  const id = `conv-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const title = (params.title || 'New Chat').trim().slice(0, 120) || 'New Chat';
  const modelSlug = params.modelSlug?.trim() || 'axiom-1-pro';

  db.prepare(
    `INSERT INTO conversations (id, title, model_slug, pinned, created_at, updated_at)
     VALUES (?, ?, ?, 0, ?, ?)`
  ).run(id, title, modelSlug, now, now);

  return {
    id,
    title,
    modelSlug,
    pinned: false,
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateConversation(
  id: string,
  patch: { title?: string; pinned?: boolean; modelSlug?: string }
): ConversationSummary | null {
  const db = ensureDb();
  const existing = getConversationById(id);
  if (!existing) return null;

  const nextTitle =
    typeof patch.title === 'string' && patch.title.trim()
      ? patch.title.trim().slice(0, 120)
      : existing.title;
  const nextPinned = typeof patch.pinned === 'boolean' ? (patch.pinned ? 1 : 0) : existing.pinned ? 1 : 0;
  const nextModel =
    typeof patch.modelSlug === 'string' && patch.modelSlug.trim()
      ? patch.modelSlug.trim()
      : existing.modelSlug;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE conversations SET title = ?, pinned = ?, model_slug = ?, updated_at = ? WHERE id = ?`
  ).run(nextTitle, nextPinned, nextModel, now, id);

  return listConversations().find((c) => c.id === id) ?? null;
}

export function deleteConversation(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  return res.changes > 0;
}

export function appendConversationMessage(params: {
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  thinkingText?: string;
  thinkingDurationMs?: number | null;
  citations?: WebCitation[];
  attachments?: Array<Pick<ChatAttachment, 'id' | 'name' | 'mimeType' | 'sizeBytes' | 'kind'>>;
  retrievedChunks?: RetrievedChunk[];
  media?: ChatMessageMedia | null;
  modelSlug?: string | null;
  executedEngine?: BaseEngineId | null;
  fallbackNotice?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number | null;
}): ChatMessageRecord {
  const db = ensureDb();
  const id = `msg-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO messages (
      id, conversation_id, role, content, thinking_text, thinking_duration_ms,
      citations_json, attachments_json, retrieved_chunks_json, media_json, model_slug,
      executed_engine, fallback_notice, input_tokens, output_tokens, latency_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.conversationId,
    params.role,
    params.content,
    params.thinkingText ?? '',
    params.thinkingDurationMs ?? null,
    JSON.stringify(params.citations ?? []),
    JSON.stringify(params.attachments ?? []),
    JSON.stringify(params.retrievedChunks ?? []),
    params.media ? JSON.stringify(params.media) : null,
    params.modelSlug ?? null,
    params.executedEngine ?? null,
    params.fallbackNotice ?? null,
    params.inputTokens ?? 0,
    params.outputTokens ?? 0,
    params.latencyMs ?? null,
    now
  );

  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, params.conversationId);

  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow;
  return hydrateMessage(row);
}

export function updateAssistantMessage(
  id: string,
  params: {
    conversationId: string;
    content: string;
    thinkingText?: string;
    thinkingDurationMs?: number | null;
    citations?: WebCitation[];
    retrievedChunks?: RetrievedChunk[];
    media?: ChatMessageMedia | null;
    modelSlug?: string | null;
    executedEngine?: BaseEngineId | null;
    fallbackNotice?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    latencyMs?: number | null;
  }
): ChatMessageRecord | null {
  const db = ensureDb();
  const existing = db
    .prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ? AND role = ?')
    .get(id, params.conversationId, 'assistant') as { id: string } | undefined;

  if (!existing) {
    return null;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE messages
     SET content = ?, thinking_text = ?, thinking_duration_ms = ?, citations_json = ?,
         retrieved_chunks_json = ?, media_json = ?, model_slug = ?, executed_engine = ?, fallback_notice = ?,
         input_tokens = ?, output_tokens = ?, latency_ms = ?
     WHERE id = ?`
  ).run(
    params.content,
    params.thinkingText ?? '',
    params.thinkingDurationMs ?? null,
    JSON.stringify(params.citations ?? []),
    JSON.stringify(params.retrievedChunks ?? []),
    params.media ? JSON.stringify(params.media) : null,
    params.modelSlug ?? null,
    params.executedEngine ?? null,
    params.fallbackNotice ?? null,
    params.inputTokens ?? 0,
    params.outputTokens ?? 0,
    params.latencyMs ?? null,
    id
  );

  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, params.conversationId);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as MessageRow;
  return hydrateMessage(row);
}

// --- Custom Models ---

interface ModelRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  base_model: string;
  system_instruction: string;
  thinking_level: string;
  response_format: string;
  enable_search_grounding: number;
  require_api_key?: number;
  rag_top_k: number;
  rag_min_score: number;
  created_at: string;
  updated_at: string;
}

function hydrateModel(db: Database.Database, row: ModelRow): CustomModel {
  const docRows = db
    .prepare('SELECT document_id FROM model_documents WHERE model_id = ?')
    .all(row.id) as Array<{ document_id: string }>;

  const baseModel: BaseEngineId =
    row.base_model === 'gemini-3.1-flash-lite'
      ? 'gemini-3.1-flash-lite'
      : row.base_model === 'axiom-local'
        ? 'axiom-local'
        : 'gemini-4-hydrogen';

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    baseModel,
    systemInstruction: row.system_instruction,
    thinkingLevel: row.thinking_level as ReasoningLevel,
    responseFormat: (row.response_format === 'json' ? 'json' : 'text') as ResponseFormat,
    enableSearchGrounding: Boolean(row.enable_search_grounding),
    requireApiKey: Boolean(row.require_api_key),
    ragTopK: row.rag_top_k,
    ragMinScore: row.rag_min_score,
    documentIds: docRows.map((d) => d.document_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listModels(): CustomModel[] {
  const db = ensureDb();
  const rows = db
    .prepare('SELECT * FROM custom_models ORDER BY updated_at DESC')
    .all() as ModelRow[];
  return rows.map((row) => hydrateModel(db, row));
}

export function getModelById(id: string): CustomModel | null {
  const db = ensureDb();
  const row = db.prepare('SELECT * FROM custom_models WHERE id = ?').get(id) as
    | ModelRow
    | undefined;
  return row ? hydrateModel(db, row) : null;
}

export function getModelBySlug(slug: string): CustomModel | null {
  const db = ensureDb();
  const row = db.prepare('SELECT * FROM custom_models WHERE slug = ?').get(slug) as
    | ModelRow
    | undefined;
  return row ? hydrateModel(db, row) : null;
}

export function createModel(input: CustomModelInput): CustomModel {
  const db = ensureDb();
  const id = `mdl-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const safeThinking =
    input.baseModel === 'axiom-local'
      ? 'MINIMAL'
      : normalizeThinkingLevel(input.baseModel, input.thinkingLevel);

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO custom_models (
        id, slug, name, description, base_model, system_instruction,
        thinking_level, response_format, enable_search_grounding, require_api_key,
        rag_top_k, rag_min_score, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.slug,
      input.name,
      input.description,
      input.baseModel,
      input.systemInstruction,
      safeThinking,
      input.responseFormat,
      input.enableSearchGrounding ? 1 : 0,
      input.requireApiKey ? 1 : 0,
      input.ragTopK,
      input.ragMinScore,
      now,
      now
    );

    const linkStmt = db.prepare(
      'INSERT OR IGNORE INTO model_documents (model_id, document_id) VALUES (?, ?)'
    );
    for (const docId of input.documentIds) {
      linkStmt.run(id, docId);
    }
  });

  tx();
  return getModelById(id)!;
}

export function updateModel(id: string, input: CustomModelInput): CustomModel | null {
  const db = ensureDb();
  const existing = getModelById(id);
  if (!existing) {
    return null;
  }

  const now = new Date().toISOString();
  const safeThinking =
    input.baseModel === 'axiom-local'
      ? 'MINIMAL'
      : normalizeThinkingLevel(input.baseModel, input.thinkingLevel);

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE custom_models
       SET slug = ?, name = ?, description = ?, base_model = ?,
           system_instruction = ?, thinking_level = ?, response_format = ?,
           enable_search_grounding = ?, require_api_key = ?, rag_top_k = ?, rag_min_score = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      input.slug,
      input.name,
      input.description,
      input.baseModel,
      input.systemInstruction,
      safeThinking,
      input.responseFormat,
      input.enableSearchGrounding ? 1 : 0,
      input.requireApiKey ? 1 : 0,
      input.ragTopK,
      input.ragMinScore,
      now,
      id
    );

    db.prepare('DELETE FROM model_documents WHERE model_id = ?').run(id);
    const linkStmt = db.prepare(
      'INSERT OR IGNORE INTO model_documents (model_id, document_id) VALUES (?, ?)'
    );
    for (const docId of input.documentIds) {
      linkStmt.run(id, docId);
    }
  });

  tx();
  return getModelById(id);
}

export function deleteModel(id: string): boolean {
  const db = ensureDb();
  const result = db.prepare('DELETE FROM custom_models WHERE id = ?').run(id);
  return result.changes > 0;
}

// --- Knowledge Documents & Chunks ---

interface DocumentRow {
  id: string;
  title: string;
  source_type: string;
  filename: string;
  collection_name: string;
  char_count: number;
  chunk_count: number;
  embedding_model: string | null;
  attached_model_count: number;
  created_at: string;
  updated_at: string;
}

export function listDocuments(): KnowledgeDocument[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT d.*,
              (SELECT COUNT(*) FROM model_documents md WHERE md.document_id = d.id) AS attached_model_count
       FROM documents d
       ORDER BY d.created_at DESC`
    )
    .all() as DocumentRow[];

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    sourceType: (r.source_type as KnowledgeDocument['sourceType']) || 'paste',
    filename: r.filename,
    collectionName: r.collection_name,
    charCount: r.char_count,
    chunkCount: r.chunk_count,
    embeddingModel: r.embedding_model,
    attachedModelCount: r.attached_model_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createDocumentWithChunks(params: {
  title: string;
  sourceType: 'upload' | 'paste';
  filename: string;
  collectionName: string;
  charCount: number;
  embeddingModel: string | null;
  chunks: Array<{ chunkIndex: number; content: string; charCount: number; embedding: number[] | null }>;
}): KnowledgeDocument {
  const db = ensureDb();
  const id = `doc-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO documents (
        id, title, source_type, filename, collection_name,
        char_count, chunk_count, embedding_model, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.title,
      params.sourceType,
      params.filename,
      params.collectionName || 'General',
      params.charCount,
      params.chunks.length,
      params.embeddingModel,
      now,
      now
    );

    const insertChunk = db.prepare(
      `INSERT INTO document_chunks (id, document_id, chunk_index, content, char_count, embedding_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const ch of params.chunks) {
      insertChunk.run(
        `${id}-ch-${ch.chunkIndex}`,
        id,
        ch.chunkIndex,
        ch.content,
        ch.charCount,
        ch.embedding ? JSON.stringify(ch.embedding) : null
      );
    }
  });

  tx();
  return listDocuments().find((d) => d.id === id)!;
}

export function getDocumentChunks(documentId: string): DocumentChunkRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.document_id, d.title as document_title, c.chunk_index, c.content, c.char_count,
              CASE WHEN c.embedding_json IS NOT NULL THEN 1 ELSE 0 END as has_embedding
       FROM document_chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.document_id = ?
       ORDER BY c.chunk_index ASC`
    )
    .all(documentId) as Array<{
    id: string;
    document_id: string;
    document_title: string;
    chunk_index: number;
    content: string;
    char_count: number;
    has_embedding: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    documentId: r.document_id,
    documentTitle: r.document_title,
    chunkIndex: r.chunk_index,
    content: r.content,
    charCount: r.char_count,
    hasEmbedding: Boolean(r.has_embedding),
  }));
}

export function deleteDocument(documentId: string): boolean {
  const db = ensureDb();
  const result = db.prepare('DELETE FROM documents WHERE id = ?').run(documentId);
  return result.changes > 0;
}

export function getCandidateChunks(documentIds?: string[]): IndexedChunkCandidate[] {
  const db = ensureDb();
  let rows: Array<{
    id: string;
    document_id: string;
    document_title: string;
    chunk_index: number;
    content: string;
    embedding_json: string | null;
  }>;

  if (documentIds && documentIds.length > 0) {
    const placeholders = documentIds.map(() => '?').join(', ');
    rows = db
      .prepare(
        `SELECT c.id, c.document_id, d.title as document_title, c.chunk_index, c.content, c.embedding_json
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.document_id IN (${placeholders})
         ORDER BY c.document_id, c.chunk_index ASC`
      )
      .all(...documentIds) as typeof rows;
  } else {
    rows = db
      .prepare(
        `SELECT c.id, c.document_id, d.title as document_title, c.chunk_index, c.content, c.embedding_json
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id
         ORDER BY c.document_id, c.chunk_index ASC`
      )
      .all() as typeof rows;
  }

  return rows.map((r) => {
    let embedding: number[] | null = null;
    if (r.embedding_json) {
      const parsed = safeParseJson<unknown>(r.embedding_json, null);
      if (Array.isArray(parsed)) {
        embedding = parsed as number[];
      }
    }
    return {
      chunkId: r.id,
      documentId: r.document_id,
      documentTitle: r.document_title,
      chunkIndex: r.chunk_index,
      content: r.content,
      embedding,
    };
  });
}

// --- Gateway API Keys ---

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  allowed_model_slugs_json: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  request_count: number;
  total_tokens: number;
  created_at: string;
}

function hydrateKey(row: ApiKeyRow): GatewayApiKey {
  let allowed: string[] | null = null;
  if (row.allowed_model_slugs_json) {
    const parsed = safeParseJson<unknown>(row.allowed_model_slugs_json, null);
    if (Array.isArray(parsed) && parsed.length > 0) {
      allowed = parsed as string[];
    }
  }
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    allowedModelSlugs: allowed,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
    requestCount: row.request_count,
    totalTokens: row.total_tokens ?? 0,
    createdAt: row.created_at,
  };
}

export function listApiKeys(): GatewayApiKey[] {
  const db = ensureDb();
  const rows = db
    .prepare('SELECT * FROM api_keys ORDER BY created_at DESC')
    .all() as ApiKeyRow[];
  return rows.map(hydrateKey);
}

export function createApiKey(params: {
  name: string;
  allowedModelSlugs: string[] | null;
}): CreatedGatewayApiKey {
  const db = ensureDb();
  const id = `key-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const { rawKey, keyPrefix, keyHash } = generateGatewayApiKey();
  const normalizedScope =
    params.allowedModelSlugs && params.allowedModelSlugs.length > 0
      ? params.allowedModelSlugs
      : null;

  db.prepare(
    `INSERT INTO api_keys (id, name, key_prefix, key_hash, allowed_model_slugs_json, revoked_at, last_used_at, request_count, total_tokens, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, 0, 0, ?)`
  ).run(
    id,
    params.name,
    keyPrefix,
    keyHash,
    normalizedScope ? JSON.stringify(normalizedScope) : null,
    now
  );

  const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id) as ApiKeyRow;
  return {
    ...hydrateKey(row),
    rawKey,
  };
}

export function revokeApiKey(id: string): GatewayApiKey | null {
  const db = ensureDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now, id);
  const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id) as ApiKeyRow | undefined;
  return row ? hydrateKey(row) : null;
}

export function deleteApiKey(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
  return res.changes > 0;
}

export function authenticateGatewayKey(rawKey: string): GatewayApiKey | null {
  const db = ensureDb();
  const candidateHash = hashApiKey(rawKey);
  const row = db
    .prepare('SELECT * FROM api_keys WHERE key_hash = ?')
    .get(candidateHash) as ApiKeyRow | undefined;

  if (!row || row.revoked_at) {
    return null;
  }
  if (!verifyApiKeyHash(rawKey, row.key_hash)) {
    return null;
  }

  const now = new Date().toISOString();
  db.prepare(
    'UPDATE api_keys SET last_used_at = ?, request_count = request_count + 1 WHERE id = ?'
  ).run(now, row.id);

  return hydrateKey({ ...row, last_used_at: now, request_count: row.request_count + 1 });
}

export function addApiKeyTokens(keyId: string, tokens: number): void {
  if (tokens <= 0) return;
  const db = ensureDb();
  db.prepare('UPDATE api_keys SET total_tokens = total_tokens + ? WHERE id = ?').run(
    Math.round(tokens),
    keyId
  );
}

// --- Request Logs & Analytics ---

interface LogRow {
  id: string;
  source: string;
  protocol: string;
  endpoint: string;
  model_slug: string;
  api_key_name: string | null;
  status_code: number;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  prompt_preview: string;
  request_payload: string;
  response_payload: string;
  retrieved_chunks_json: string;
  error_message: string | null;
  created_at: string;
}

function hydrateLog(row: LogRow): RequestLog {
  const validProtocols: ApiProtocol[] = ['chat', 'openai', 'claude', 'gemini', 'image', 'video'];
  return {
    id: row.id,
    source:
      row.source === 'gateway'
        ? 'gateway'
        : row.source === 'chat'
          ? 'chat'
          : row.source === 'media'
            ? 'media'
            : 'playground',
    protocol: (validProtocols.includes(row.protocol as ApiProtocol)
      ? row.protocol
      : 'openai') as ApiProtocol,
    endpoint: row.endpoint,
    modelSlug: row.model_slug,
    apiKeyName: row.api_key_name,
    statusCode: row.status_code,
    latencyMs: row.latency_ms,
    inputTokens: row.input_tokens ?? 0,
    outputTokens: row.output_tokens ?? 0,
    totalTokens: row.total_tokens ?? 0,
    promptPreview: row.prompt_preview,
    requestPayload: row.request_payload,
    responsePayload: row.response_payload,
    retrievedChunks: safeParseJson<RetrievedChunk[]>(row.retrieved_chunks_json, []),
    errorMessage: row.error_message,
    createdAt: row.created_at,
  };
}

export function recordRequestLog(entry: {
  source: 'chat' | 'playground' | 'gateway' | 'media';
  protocol: ApiProtocol;
  endpoint: string;
  modelSlug: string;
  apiKeyName: string | null;
  statusCode: number;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  promptPreview: string;
  requestPayload: unknown;
  responsePayload: unknown;
  retrievedChunks: RetrievedChunk[];
  errorMessage?: string | null;
}): RequestLog {
  const db = ensureDb();
  const id = `log-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const inTok = Math.max(0, Math.round(entry.inputTokens ?? 0));
  const outTok = Math.max(0, Math.round(entry.outputTokens ?? 0));
  const totTok = Math.max(inTok + outTok, Math.round(entry.totalTokens ?? 0));

  db.prepare(
    `INSERT INTO request_logs (
      id, source, protocol, endpoint, model_slug, api_key_name, status_code,
      latency_ms, input_tokens, output_tokens, total_tokens,
      prompt_preview, request_payload, response_payload,
      retrieved_chunks_json, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    entry.source,
    entry.protocol,
    entry.endpoint,
    entry.modelSlug,
    entry.apiKeyName,
    entry.statusCode,
    Math.max(0, Math.round(entry.latencyMs)),
    inTok,
    outTok,
    totTok,
    entry.promptPreview.slice(0, 240),
    JSON.stringify(entry.requestPayload, null, 2),
    JSON.stringify(entry.responsePayload, null, 2),
    JSON.stringify(entry.retrievedChunks),
    entry.errorMessage ?? null,
    now
  );

  const row = db.prepare('SELECT * FROM request_logs WHERE id = ?').get(id) as LogRow;
  return hydrateLog(row);
}

export function queryRequestLogs(filters: {
  search?: string;
  protocol?: 'all' | ApiProtocol;
  status?: 'all' | 'success' | 'error';
  limit?: number;
}): RequestLog[] {
  const db = ensureDb();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters.protocol && filters.protocol !== 'all') {
    clauses.push('protocol = ?');
    params.push(filters.protocol);
  }
  if (filters.status === 'success') {
    clauses.push('status_code >= 200 AND status_code < 300');
  } else if (filters.status === 'error') {
    clauses.push('status_code >= 400');
  }
  if (filters.search && filters.search.trim()) {
    const pattern = `%${filters.search.trim()}%`;
    clauses.push(
      '(model_slug LIKE ? OR prompt_preview LIKE ? OR endpoint LIKE ? OR COALESCE(api_key_name, \'\') LIKE ?)'
    );
    params.push(pattern, pattern, pattern, pattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(filters.limit ?? 120, 250));

  const rows = db
    .prepare(`SELECT * FROM request_logs ${whereSql} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as LogRow[];

  return rows.map(hydrateLog);
}

export function clearRequestLogs(): void {
  const db = ensureDb();
  db.prepare('DELETE FROM request_logs').run();
}

export function getUsageAnalytics(): UsageAnalytics {
  const db = ensureDb();
  const summary = db
    .prepare(
      `SELECT COUNT(*) as total_requests,
              SUM(CASE WHEN status_code >= 200 AND status_code < 300 THEN 1 ELSE 0 END) as ok_count,
              AVG(latency_ms) as avg_latency,
              SUM(input_tokens) as input_tokens,
              SUM(output_tokens) as output_tokens,
              SUM(total_tokens) as total_tokens
       FROM request_logs`
    )
    .get() as {
    total_requests: number;
    ok_count: number | null;
    avg_latency: number | null;
    input_tokens: number | null;
    output_tokens: number | null;
    total_tokens: number | null;
  };

  const byProtocolRows = db
    .prepare(
      `SELECT protocol, COUNT(*) as requests, SUM(total_tokens) as tokens
       FROM request_logs
       GROUP BY protocol
       ORDER BY requests DESC`
    )
    .all() as Array<{ protocol: string; requests: number; tokens: number | null }>;

  const byModelRows = db
    .prepare(
      `SELECT model_slug, COUNT(*) as requests, SUM(total_tokens) as tokens, AVG(latency_ms) as avg_latency
       FROM request_logs
       GROUP BY model_slug
       ORDER BY requests DESC
       LIMIT 10`
    )
    .all() as Array<{
    model_slug: string;
    requests: number;
    tokens: number | null;
    avg_latency: number | null;
  }>;

  const totalRequests = summary.total_requests ?? 0;
  const okCount = summary.ok_count ?? 0;

  return {
    totalRequests,
    successRate: totalRequests > 0 ? Math.round((okCount / totalRequests) * 100) : 100,
    avgLatencyMs: Math.round(summary.avg_latency ?? 0),
    totalInputTokens: summary.input_tokens ?? 0,
    totalOutputTokens: summary.output_tokens ?? 0,
    totalTokens: summary.total_tokens ?? 0,
    byProtocol: byProtocolRows.map((r) => ({
      protocol: (['chat', 'openai', 'claude', 'gemini', 'image', 'video'].includes(r.protocol)
        ? r.protocol
        : 'openai') as ApiProtocol,
      requests: r.requests,
      tokens: r.tokens ?? 0,
    })),
    byModel: byModelRows.map((r) => ({
      modelSlug: r.model_slug,
      requests: r.requests,
      tokens: r.tokens ?? 0,
      avgLatencyMs: Math.round(r.avg_latency ?? 0),
    })),
  };
}

// --- Gateway Settings (Switchable Keyless / Private / Strict API Access) ---

interface GatewaySettingsRow {
  id: string;
  api_access_mode: string;
  default_engine_mode: string;
  updated_at: string;
}

export function getGatewaySettings(): GatewaySettings {
  const db = ensureDb();
  const row = db
    .prepare('SELECT * FROM gateway_settings WHERE id = ?')
    .get('default') as GatewaySettingsRow | undefined;

  if (!row) {
    const now = new Date().toISOString();
    return { apiAccessMode: 'open', defaultEngineMode: 'cloud', updatedAt: now };
  }

  const apiAccessMode: ApiAccessMode =
    row.api_access_mode === 'private-models-only'
      ? 'private-models-only'
      : row.api_access_mode === 'key-required'
        ? 'key-required'
        : 'open';

  const defaultEngineMode: EngineMode =
    row.default_engine_mode === 'local' ? 'local' : 'cloud';

  return {
    apiAccessMode,
    defaultEngineMode,
    updatedAt: row.updated_at,
  };
}

export function updateGatewaySettings(patch: {
  apiAccessMode?: ApiAccessMode;
  defaultEngineMode?: EngineMode;
}): GatewaySettings {
  const db = ensureDb();
  const current = getGatewaySettings();
  const nextAccess = patch.apiAccessMode ?? current.apiAccessMode;
  const nextEngine = patch.defaultEngineMode ?? current.defaultEngineMode;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO gateway_settings (id, api_access_mode, default_engine_mode, updated_at)
     VALUES ('default', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       api_access_mode = excluded.api_access_mode,
       default_engine_mode = excluded.default_engine_mode,
       updated_at = excluded.updated_at`
  ).run(nextAccess, nextEngine, now);

  return getGatewaySettings();
}

// --- Free Media Generations Gallery (Images & Videos) ---

interface MediaGenerationRow {
  id: string;
  kind: string;
  prompt: string;
  style: string;
  aspect_ratio: string;
  duration_sec: number;
  seed: number;
  engine: string;
  blueprint_json: string;
  image_data_url: string | null;
  created_at: string;
}

function hydrateMediaGeneration(row: MediaGenerationRow): MediaGenerationRecord {
  return {
    id: row.id,
    kind: row.kind === 'video' ? 'video' : 'image',
    prompt: row.prompt,
    style: row.style as MediaArtStyle,
    aspectRatio: row.aspect_ratio as MediaAspectRatio,
    durationSec: row.duration_sec ?? 5,
    seed: row.seed,
    engine: row.engine === 'cloud' ? 'cloud' : 'local',
    blueprint: safeParseJson<SceneBlueprint>(row.blueprint_json, {} as SceneBlueprint),
    imageDataUrl: row.image_data_url ?? null,
    createdAt: row.created_at,
  };
}

export function listMediaGenerations(kind?: 'all' | 'image' | 'video'): MediaGenerationRecord[] {
  const db = ensureDb();
  let rows: MediaGenerationRow[];
  if (kind === 'image' || kind === 'video') {
    rows = db
      .prepare('SELECT * FROM media_generations WHERE kind = ? ORDER BY created_at DESC')
      .all(kind) as MediaGenerationRow[];
  } else {
    rows = db
      .prepare('SELECT * FROM media_generations ORDER BY created_at DESC')
      .all() as MediaGenerationRow[];
  }
  return rows.map(hydrateMediaGeneration);
}

export function createMediaGeneration(input: {
  kind: 'image' | 'video';
  prompt: string;
  style: MediaArtStyle;
  aspectRatio: MediaAspectRatio;
  durationSec: number;
  seed: number;
  engine: EngineMode;
  blueprint: SceneBlueprint;
  imageDataUrl?: string | null;
}): MediaGenerationRecord {
  const db = ensureDb();
  const id = `med-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO media_generations (
      id, kind, prompt, style, aspect_ratio, duration_sec, seed, engine, blueprint_json, image_data_url, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.kind,
    input.prompt.slice(0, 10_000),
    input.style,
    input.aspectRatio,
    Math.max(1, Math.min(120, Math.round(input.durationSec))),
    Math.round(input.seed),
    input.engine,
    JSON.stringify(input.blueprint),
    input.imageDataUrl ?? null,
    now
  );

  const row = db.prepare('SELECT * FROM media_generations WHERE id = ?').get(id) as MediaGenerationRow;
  return hydrateMediaGeneration(row);
}

export function deleteMediaGeneration(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare('DELETE FROM media_generations WHERE id = ?').run(id);
  return res.changes > 0;
}
