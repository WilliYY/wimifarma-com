import type { SemanticMessageResult } from './semantic-interpreter-client.js';

type LookupOptions = {
  allowed: boolean;
  forbiddenText: string;
  baseUrl: string;
  token: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
};

type LookupReply = { text: string; engine: 'local' | 'blocked'; reason: string };
type QuoteItem = { produto: string; ean: string; quantidade: string; ganhador: string };

const SEARCH_LIMIT = 20;
const DISPLAY_LIMIT = 5;

export async function resolveCotacaoLookup(
  semantic: Pick<SemanticMessageResult, 'status' | 'intent' | 'message' | 'module'>,
  options: LookupOptions,
): Promise<LookupReply | null> {
  if (semantic.status !== 'resolved' || semantic.intent !== 'consultar_cotacao') return null;
  if (!options.allowed || semantic.module !== 'cotacao') {
    return { engine: 'blocked', reason: 'blocked_module:cotacao_lookup', text: options.forbiddenText };
  }
  const query = /^cota[cç][aã]o\s+(.+)$/iu.exec(semantic.message.trim())?.[1].trim() || '';
  if (!query || query.length > 140 || !/[a-z0-9]{2}/u.test(normalize(query))) {
    return { engine: 'local', reason: 'cotacao_lookup_query', text: 'Informe o produto ou o EAN para consultar a cotação.' };
  }
  const unavailable: LookupReply = {
    engine: 'local', reason: 'cotacao_lookup_unavailable',
    text: 'Não consegui consultar a cotação agora. Tente novamente em instantes.',
  };
  if (!options.baseUrl || !options.token) return unavailable;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(10000, Math.max(100, options.timeoutMs)));
  try {
    const url = new URL(options.baseUrl.replace(/\/+$/u, '') + '/api/internal/search');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(SEARCH_LIMIT));
    const response = await (options.fetchImpl || fetch)(url, {
      method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/json', 'X-Internal-Token': options.token },
    });
    if (!response.ok) return unavailable;
    const data = await response.json();
    if (data?.ok !== true || !Array.isArray(data.items) || !data.items.every(isQuoteItem)) return unavailable;
    const items: QuoteItem[] = data.items;
    const matches = items.filter(item => matchesQuery(item, query));
    if (!matches.length) {
      return {
        engine: 'local', reason: 'cotacao_lookup_empty',
        text: 'Não encontrei uma correspondência nos resultados da cotação. Informe o EAN ou a apresentação do produto.',
      };
    }
    const lines = matches.slice(0, DISPLAY_LIMIT).map(item => [
      field(item.produto, 120),
      'EAN ' + field(item.ean, 20) + ' · Qtd. ' + field(item.quantidade, 24),
      'Ganhador · ' + field(item.ganhador, 160),
    ].join('\n'));
    if (matches.length > DISPLAY_LIMIT || items.length >= SEARCH_LIMIT) {
      lines.push('A busca pode ter mais resultados. Informe o EAN para refinar.');
    }
    return { engine: 'local', reason: 'cotacao_lookup', text: 'Cotação\n\n' + lines.join('\n\n') };
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timeout);
  }
}

function isQuoteItem(item: unknown): item is QuoteItem {
  if (!item || typeof item !== 'object') return false;
  const row = item as Partial<QuoteItem>;
  return typeof row.produto === 'string' && typeof row.ean === 'string'
    && typeof row.quantidade === 'string' && typeof row.ganhador === 'string' && !!row.ganhador.trim();
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim();
}

function matchesQuery(item: QuoteItem, query: string): boolean {
  const terms = normalize(query);
  const ean = /^(?:ean )?(\d{8,14})$/u.exec(terms)?.[1];
  if (ean) return item.ean.replace(/\D/gu, '') === ean;
  // A busca da planilha ignora letras isoladas e considera todas as colunas.
  // Confirme o termo curto junto do nome, sem confundir "vitamina D c/30" com "vitamina C".
  if (/\b[a-z0-9]\b/u.test(terms)) return (' ' + normalize(item.produto) + ' ').includes(' ' + terms + ' ');
  return true;
}

function field(value: string, max: number): string {
  const clean = value.replace(/\s+/gu, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean || '—';
}
